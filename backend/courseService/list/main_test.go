package main

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/google/go-cmp/cmp"
	"github.com/jackstenglein/chess-dojo-scheduler/backend/courseService/coursetest"
)

// TestList runs the list cases of testdata/access_cases.json, one per row of the
// C4 list table, against a store holding every course of the cases.
func TestList(t *testing.T) {
	cases := coursetest.LoadCases(t)
	for _, tc := range cases.List {
		t.Run(tc.Row, func(t *testing.T) {
			original := repository
			repository = cases.Repository(t, cases.AllCourseNames()...)
			t.Cleanup(func() { repository = original })

			caller := ""
			if tc.Caller != nil {
				caller = cases.Users[*tc.Caller].Username
			}
			req := coursetest.Request(caller)
			req.RawPath = tc.Path
			req.QueryStringParameters = tc.Query
			if tc.Type != "" {
				req.PathParameters = map[string]string{"type": tc.Type}
			}

			resp, err := handler(context.Background(), req)
			if err != nil {
				t.Fatal(err)
			}

			coursetest.CheckResponse(t, resp, tc.Want)
			var body ListCoursesResponse
			if err := json.Unmarshal([]byte(resp.Body), &body); err != nil {
				t.Fatal(err)
			}
			ids := []string{}
			for _, c := range body.Courses {
				ids = append(ids, c.Id)
			}
			if diff := cmp.Diff(tc.Want.Ids, ids); diff != "" {
				t.Errorf("course ids mismatch (-want +got):\n%s", diff)
			}
		})
	}
}

func TestMemberListOwner(t *testing.T) {
	table := []struct {
		name       string
		username   string
		isAdmin    bool
		ownerParam string
		want       string
		status     int
	}{
		{name: "OwnCourses", username: "memberA", want: "memberA"},
		{name: "AdminChoosesTheOwner", username: "admin", isAdmin: true, ownerParam: "memberA", want: "memberA"},
		{name: "AdminWithoutParameter", username: "admin", isAdmin: true, want: "admin"},
		{name: "NonAdminParameterIgnored", username: "memberB", ownerParam: "memberA", want: "memberB"},
		{name: "Anonymous", status: 403},
	}
	for _, tc := range table {
		t.Run(tc.name, func(t *testing.T) {
			got, err := memberListOwner(tc.username, tc.isAdmin, tc.ownerParam)
			if tc.status != 0 {
				if err == nil {
					t.Fatalf("memberListOwner() = %q, want a %d", got, tc.status)
				}
				return
			}
			if err != nil || got != tc.want {
				t.Errorf("memberListOwner() = %q, %v, want %q", got, err, tc.want)
			}
		})
	}
}

// A9: DynamoDB filters after it cuts a page, so with member courses excluded
// a catalogue page can be empty and still carry a key the client must follow.
func TestCataloguePagesCarryTheKeyToFollow(t *testing.T) {
	cases := coursetest.LoadCases(t)
	r := cases.Repository(t, cases.AllCourseNames()...)
	r.PageSize = 2
	original := repository
	repository = r
	t.Cleanup(func() { repository = original })

	var pages []ListCoursesResponse
	startKey := ""
	for {
		req := coursetest.Request("admin")
		req.RawPath = "/courses"
		req.QueryStringParameters = map[string]string{"startKey": startKey}
		resp, err := handler(context.Background(), req)
		if err != nil {
			t.Fatal(err)
		}
		coursetest.CheckResponse(t, resp, coursetest.Want{Status: 200})
		var page ListCoursesResponse
		if err := json.Unmarshal([]byte(resp.Body), &page); err != nil {
			t.Fatal(err)
		}
		pages = append(pages, page)
		if page.LastEvaluatedKey == "" || len(pages) > 10 {
			break
		}
		startKey = page.LastEvaluatedKey
	}

	if len(pages[0].Courses) != 0 || pages[0].LastEvaluatedKey == "" {
		t.Errorf("first page = %d courses, key %q; want an empty page with a key", len(pages[0].Courses), pages[0].LastEvaluatedKey)
	}
	ids := []string{}
	for _, p := range pages {
		for _, c := range p.Courses {
			ids = append(ids, c.Id)
		}
	}
	if diff := cmp.Diff([]string{"coach-opening", "dojo-opening"}, ids); diff != "" {
		t.Errorf("ids over all pages (-want +got):\n%s", diff)
	}
}
