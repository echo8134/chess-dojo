package main

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/aws/aws-lambda-go/lambda"
	"github.com/google/uuid"
	"github.com/jackstenglein/chess-dojo-scheduler/backend/api"
	"github.com/jackstenglein/chess-dojo-scheduler/backend/api/errors"
	"github.com/jackstenglein/chess-dojo-scheduler/backend/api/log"
	"github.com/jackstenglein/chess-dojo-scheduler/backend/database"
)

var repository interface {
	database.CourseSetter
	database.CourseGetter
	ListMemberCourses(owner, startKey string) ([]database.Course, string, error)
} = database.DynamoDB

// memberCourseLimit is the number of MEMBER courses a member may own.
const memberCourseLimit = 20

// memberTextLimit is the most characters of a MEMBER course name, chapter name,
// module id and module name.
const memberTextLimit = 100

var (
	memberCourseKinds  = []string{"", "games", "opening", "tactics", "lesson"}
	memberCourseModes  = []string{"", "read", "solve", "memorize", "lesson"}
	offeredCourseModes = []string{"read", "solve", "book"}
	boardOrientations  = []string{"", "white", "black"}

	// memberIdSuffix follows "{owner}." in the id of a MEMBER course, so that a
	// deleted course's id, and the links to it, can only be reused by its owner.
	memberIdSuffix = regexp.MustCompile(`^[A-Za-z0-9_-]{8,40}$`)
)

// courseOwner holds the owner fields a saved course carries.
type courseOwner struct {
	username    string
	displayName string
	stripeId    string
}

// conflictResponse is the body of a 409: the stored course, so the client can
// rebase its edits without another request.
type conflictResponse struct {
	Code    int              `json:"code"`
	Message string           `json:"message"`
	Course  *database.Course `json:"course"`
}

func main() {
	lambda.Start(handler)
}

func handler(ctx context.Context, event api.Request) (api.Response, error) {
	log.SetRequestId(event.RequestContext.RequestID)
	log.Infof("Event: %#v", event)

	info := api.GetUserInfo(event)
	if info.Username == "" {
		err := errors.New(403, "Invalid request: username is required", "")
		return api.Failure(err), nil
	}

	user, err := repository.GetUser(info.Username)
	if err != nil {
		return api.Failure(err), nil
	}

	course := &database.Course{}
	if err := json.Unmarshal([]byte(event.Body), course); err != nil {
		err := errors.Wrap(400, "Invalid request: body could not be unmarshalled", "json.Unmarshal failed", err)
		return api.Failure(err), nil
	}
	baseRevision := course.Revision

	// Before the stored item is read: a refusal that depended on whether the
	// course exists would tell a member which ids other members use.
	if err := checkMemberIdPrefix(user, course); err != nil {
		return api.Failure(err), nil
	}

	var stored *database.Course
	if course.Id != "" && course.Type != "" {
		if stored, err = fetchStored(course); err != nil {
			return api.Failure(err), nil
		}
	}
	if baseRevision != "" && stored == nil {
		return api.Failure(errors.New(404, "This course no longer exists.", "")), nil
	}

	ownedMemberCourses := 0
	if course.Type == database.Member && stored == nil {
		if ownedMemberCourses, err = countMemberCourses(user.Username); err != nil {
			return api.Failure(err), nil
		}
	}

	owner, err := authorizeWrite(user, course, stored, ownedMemberCourses)
	if err != nil {
		return api.Failure(err), nil
	}

	if stored == nil {
		if err := setNewCourseId(course, owner.username); err != nil {
			return api.Failure(err), nil
		}
	}

	if err := checkCourse(course); err != nil {
		return api.Failure(err), nil
	}

	setDefaults(course, owner)
	course.MilestoneCount = countMilestones(course)
	course.Revision = database.CourseRevision(baseRevision, course)

	var saveErr error
	if user.IsAdmin {
		saveErr = repository.AdminSetCourse(course, baseRevision)
	} else {
		saveErr = repository.SetCourse(course, baseRevision)
	}
	var aerr *errors.Error
	if errors.As(saveErr, &aerr) && aerr.Code == 409 {
		return conflict(user, course, aerr), nil
	}
	if saveErr != nil {
		return api.Failure(saveErr), nil
	}
	return api.Success(course), nil
}

// checkMemberIdPrefix refuses, for any caller who is not an admin, a MEMBER
// course whose id is not under the caller's username. Every such id answers the
// same 403 whether or not the course exists.
func checkMemberIdPrefix(caller *database.User, course *database.Course) error {
	if caller.IsAdmin || course.Type != database.Member || course.Id == "" {
		return nil
	}
	if !strings.HasPrefix(course.Id, caller.Username+".") {
		return errors.New(403, "Invalid request: a course id must start with your username and a dot", "")
	}
	return nil
}

// fetchStored returns the stored version of the course, or nil if none exists.
func fetchStored(course *database.Course) (*database.Course, error) {
	stored, err := repository.GetCourseForWrite(string(course.Type), course.Id)
	var aerr *errors.Error
	if errors.As(err, &aerr) && aerr.Code == 404 {
		return nil, nil
	}
	return stored, err
}

// countMemberCourses reads every page, because the owner filter runs after
// DynamoDB cuts a page and a page can hold none of the owner's courses. The cap
// it feeds is best effort: the count reads an eventually consistent index and
// is a separate step from the put, so parallel creates can pass it. Exact
// enforcement needs a counter on the user or a transaction.
func countMemberCourses(owner string) (int, error) {
	count := 0
	startKey := ""
	for {
		courses, lastKey, err := repository.ListMemberCourses(owner, startKey)
		if err != nil {
			return 0, err
		}
		count += len(courses)
		if lastKey == "" {
			return count, nil
		}
		startKey = lastKey
	}
}

// authorizeWrite applies the authorization table of PUT /courses to a caller, the
// request body and the stored course (nil when there is none). It returns the
// owner fields the saved course carries, or the refusal.
func authorizeWrite(caller *database.User, course, stored *database.Course, ownedMemberCourses int) (courseOwner, error) {
	switch {
	case caller.IsAdmin:
		return adminOwner(caller, course, stored), nil

	case course.Type == database.Member:
		if !caller.IsSubscribed() {
			return courseOwner{}, errors.New(403, "Invalid request: a subscription is required to save your own courses", "")
		}
		if stored == nil {
			if ownedMemberCourses >= memberCourseLimit {
				return courseOwner{}, errors.New(400, fmt.Sprintf("Invalid request: you can have at most %d courses of your own", memberCourseLimit), "")
			}
			return courseOwner{username: caller.Username, displayName: caller.DisplayName}, nil
		}
		if stored.Owner != caller.Username {
			return courseOwner{}, errors.New(403, "Invalid request: this course belongs to someone else", "")
		}
		return storedOwner(stored), nil

	case caller.IsCoach:
		if caller.CoachInfo == nil || caller.CoachInfo.StripeId == "" {
			return courseOwner{}, errors.New(400, "Invalid request: user must complete Stripe onboarding first", "")
		}
		if stored == nil {
			return courseOwner{username: caller.Username, displayName: caller.DisplayName, stripeId: caller.CoachInfo.StripeId}, nil
		}
		if stored.Owner != caller.Username {
			return courseOwner{}, errors.New(403, "Invalid request: this course belongs to someone else", "")
		}
		return storedOwner(stored), nil

	default:
		return courseOwner{}, errors.New(403, "Invalid request: user is not a coach or admin", "")
	}
}

// setNewCourseId gives a created course its id. A MEMBER course id is the
// username of the owner the saved course carries, a dot and a suffix, for an
// admin too: otherwise the owner could never save it, because the id check
// before the stored read refuses a foreign prefix.
func setNewCourseId(course *database.Course, owner string) error {
	if course.Type != database.Member {
		course.Id = cmp.Or(course.Id, uuid.NewString())
		return nil
	}
	if course.Id == "" {
		course.Id = owner + "." + uuid.NewString()
		return nil
	}
	suffix, ok := strings.CutPrefix(course.Id, owner+".")
	if !ok || !memberIdSuffix.MatchString(suffix) {
		return errors.New(400, fmt.Sprintf("Invalid request: id must be `%s.` followed by 8 to 40 of A-Z, a-z, 0-9, _ and -", owner), "")
	}
	return nil
}

func storedOwner(stored *database.Course) courseOwner {
	return courseOwner{username: stored.Owner, displayName: stored.OwnerDisplayName, stripeId: stored.StripeId}
}

// adminOwner lets an admin set the owner fields, falling back to the stored
// course and then to the admin.
func adminOwner(admin *database.User, course, stored *database.Course) courseOwner {
	owner := courseOwner{username: course.Owner, displayName: course.OwnerDisplayName, stripeId: course.StripeId}
	if stored != nil {
		owner.username = cmp.Or(owner.username, stored.Owner)
		owner.displayName = cmp.Or(owner.displayName, stored.OwnerDisplayName)
		owner.stripeId = cmp.Or(owner.stripeId, stored.StripeId)
	}
	owner.username = cmp.Or(owner.username, admin.Username)
	owner.displayName = cmp.Or(owner.displayName, admin.DisplayName)
	if admin.CoachInfo != nil {
		owner.stripeId = cmp.Or(owner.stripeId, admin.CoachInfo.StripeId)
	}
	return owner
}

// conflict answers a failed revision condition with the course as it is stored
// now. The caller passes the authorization table again against that version, so
// the body shows only a course the caller may write.
func conflict(user *database.User, course *database.Course, cause *errors.Error) api.Response {
	stored, err := repository.GetCourseForWrite(string(course.Type), course.Id)
	if err != nil {
		return api.Failure(err)
	}
	if _, err := authorizeWrite(user, course, stored, 0); err != nil {
		return api.Failure(err)
	}
	log.Warn(cause)
	resp := api.Success(conflictResponse{
		Code:    cause.Code,
		Message: cause.PublicMessage,
		Course:  stored,
	})
	resp.StatusCode = 409
	return resp
}

func checkCourse(course *database.Course) error {
	for i, mode := range course.OfferedModes {
		if !slices.Contains(offeredCourseModes, mode) || slices.Contains(course.OfferedModes[:i], mode) {
			return invalidField("offeredModes", "must contain only read, solve or book, each at most once")
		}
	}
	if err := checkMilestones(course); err != nil {
		return err
	}
	if course.Type == database.Member {
		return checkMemberCourse(course)
	}

	if course.Type == "" {
		return errors.New(400, fmt.Sprintf("Invalid course type: `%s`", course.Type), "")
	}

	if err := checkStatus(course); err != nil {
		return err
	}

	if course.Name == "" {
		return errors.New(400, "Invalid request: course name cannot be empty", "")
	}

	if course.Description == "" {
		return errors.New(400, "Invalid request: course description cannot be empty", "")
	}

	if !course.Color.IsValid() {
		return errors.New(400, fmt.Sprintf("Invalid course color: `%s`", course.Color), "")
	}

	if len(course.Cohorts) == 0 {
		return errors.New(400, "Invalid request: cohorts cannot be empty", "")
	}
	for _, c := range course.Cohorts {
		if !c.IsValid() {
			return errors.New(400, fmt.Sprintf("Invalid cohort: `%s`", c), "")
		}
	}

	if course.CohortRange == "" {
		return errors.New(400, "Invalid request: cohortRange cannot be empty", "")
	}

	if (course.AvailableForFreeUsers || !course.IncludedWithSubscription) && len(course.PurchaseOptions) == 0 {
		return errors.New(400, "Invalid request: purchaseOptions cannot be empty when availableForFreeUsers is true or includedWithSubscription is false", "")
	}
	for _, option := range course.PurchaseOptions {
		if option.FullPrice < 100 {
			return errors.New(400, "Invalid request: fullPrice must be at least $1", "")
		}
		if option.CurrentPrice > 0 && option.CurrentPrice < 100 {
			return errors.New(400, "Invalid request: currentPrice must be at least $1 if set", "")
		}
		if option.CurrentPrice > option.FullPrice {
			return errors.New(400, "Invalid request: currentPrice must be less than or equal to fullPrice", "")
		}
		for _, sp := range option.SellingPoints {
			if sp.Description == "" {
				return errors.New(400, "Invalid request: selling point description cannot be empty", "")
			}
		}
	}

	return nil
}

// checkMemberCourse checks the fields normalizeMemberCourse keeps. The others
// are dropped, not refused, so the admin form and older clients still save.
func checkMemberCourse(course *database.Course) error {
	if n := utf8.RuneCountInString(course.Name); n == 0 || n > memberTextLimit {
		return invalidField("name", fmt.Sprintf("must have 1 to %d characters", memberTextLimit))
	}
	if err := checkStatus(course); err != nil {
		return err
	}
	if !slices.Contains(memberCourseKinds, course.Kind) {
		return invalidField("kind", "must be empty or one of games, opening, tactics, lesson")
	}
	if !slices.Contains(memberCourseModes, course.DefaultMode) {
		return invalidField("defaultMode", "must be empty or one of read, solve, memorize, lesson")
	}
	for i, chapter := range course.Chapters {
		field := fmt.Sprintf("chapters[%d]", i)
		if chapter == nil {
			return invalidField(field, "cannot be null")
		}
		if utf8.RuneCountInString(chapter.Name) > memberTextLimit {
			return invalidField(field+".name", fmt.Sprintf("must have at most %d characters", memberTextLimit))
		}
		for j, module := range chapter.Modules {
			field := fmt.Sprintf("%s.modules[%d]", field, j)
			if module == nil {
				return invalidField(field, "cannot be null")
			}
			if n := utf8.RuneCountInString(module.Id); n == 0 || n > memberTextLimit {
				return invalidField(field+".id", fmt.Sprintf("must have 1 to %d characters", memberTextLimit))
			}
			if utf8.RuneCountInString(module.Name) > memberTextLimit {
				return invalidField(field+".name", fmt.Sprintf("must have at most %d characters", memberTextLimit))
			}
			if !slices.Contains(boardOrientations, module.BoardOrientation) {
				return invalidField(field+".boardOrientation", "must be empty, white or black")
			}
		}
	}
	return nil
}

func invalidField(field, rule string) error {
	return errors.New(400, "Invalid request: "+field+" "+rule, "")
}

func checkStatus(course *database.Course) error {
	if course.Status != "" && course.Status != database.CourseStatusDraft && course.Status != database.CourseStatusPublished {
		return errors.New(400, fmt.Sprintf("Invalid course status: `%s`", course.Status), "")
	}
	return nil
}

func setDefaults(course *database.Course, owner courseOwner) {
	course.Owner = owner.username
	course.OwnerDisplayName = owner.displayName
	course.StripeId = owner.stripeId

	if course.Status == "" {
		course.Status = database.CourseStatusDraft
	}
	if course.Color == "" {
		course.Color = database.CourseColor_None
	}

	for i, option := range course.PurchaseOptions {
		if len(option.CourseIds) > 0 {
			found := slices.Contains(option.CourseIds, course.Id)
			if !found {
				course.PurchaseOptions[i].CourseIds = append(option.CourseIds, course.Id)
			}
		}
	}

	if course.Type == database.Member {
		normalizeMemberCourse(course)
	}
}

// normalizeMemberCourse keeps only what the reader's editor writes. Members
// author courses other subscribers open: a video module's videoUrls would be an
// iframe source on their page, and the catalogue fields are projected into
// SummaryIndex, where every catalogue scan and every count would read them.
func normalizeMemberCourse(course *database.Course) {
	var chapters []*database.Chapter
	if course.Chapters != nil {
		chapters = make([]*database.Chapter, len(course.Chapters))
	}
	for i, chapter := range course.Chapters {
		var modules []*database.CourseModule
		if chapter.Modules != nil {
			modules = make([]*database.CourseModule, len(chapter.Modules))
		}
		for j, module := range chapter.Modules {
			modules[j] = &database.CourseModule{
				Id:               module.Id,
				Name:             module.Name,
				Type:             database.PgnViewer,
				Pgns:             module.Pgns,
				BoardOrientation: module.BoardOrientation,
			}
		}
		chapters[i] = &database.Chapter{Name: chapter.Name, Modules: modules, MilestoneDescription: chapter.MilestoneDescription, MilestoneTasks: chapter.MilestoneTasks}
	}

	*course = database.Course{
		Type:             course.Type,
		Id:               course.Id,
		Owner:            course.Owner,
		OwnerDisplayName: course.OwnerDisplayName,
		Name:             course.Name,
		Color:            database.CourseColor_None,
		Chapters:         chapters,
		Status:           course.Status,
		AllowExport:      course.AllowExport,
		Revision:         course.Revision,
		DefaultMode:      course.DefaultMode,
		OfferedModes:     course.OfferedModes,
		Kind:             course.Kind,
		ItemsKeyed:       course.ItemsKeyed,
		MilestoneMode:    course.MilestoneMode,
	}
}
