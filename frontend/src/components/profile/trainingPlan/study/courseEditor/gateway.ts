/**
 * The server protocol for courses. Private to the editor: nothing in this file is exported
 * from index.ts, and no UI imports it.
 *
 * `CourseGateway` turns HTTP into outcomes the session can act on. Status codes, axios errors
 * and the request shape stop here: every method resolves, and no error is thrown past it.
 */
import {
    CourseApiContextType,
    deleteCourse,
    listAdminCourses,
    listMemberCoursePage,
    readCourseRequestError,
} from '@/api/courseApi';
import { Course, CourseStatus, CourseType } from '@/database/course';
import { CourseRef, CourseSummary } from './model';

export type EditorCourseApi = Pick<CourseApiContextType, 'getCourse' | 'setCourse'> &
    Partial<Pick<CourseApiContextType, 'listCourses' | 'setCourseCover'>>;

/** The calls of api/courseApi.ts the editor makes. */
export type CourseApi = Pick<CourseApiContextType, 'getCourse' | 'listCourses' | 'setCourse'> & {
    setCourseCover?: CourseApiContextType['setCourseCover'];
    deleteCourse: typeof deleteCourse;
    listMemberCoursePage: typeof listMemberCoursePage;
};

/** The network failed, or the server answered with a status the protocol does not name. */
interface Unavailable {
    kind: 'unavailable';
    error: unknown;
}

export type ReadResult =
    | { kind: 'ok'; course: Course }
    /** The caller may see the course but not its content. `chapters` is absent. */
    | { kind: 'blocked'; course: Course }
    | { kind: 'notFound' }
    | Unavailable;

export type WriteResult =
    /** The course as the server stored it, with the new revision. */
    | { kind: 'saved'; course: Course }
    /**
     * 409. The stored revision is neither the one the request carried nor the one this body
     * would get, so nothing was written now. The answer carries the stored course, so the
     * session rebases without a second request. When it does not, the gateway reads it.
     */
    | { kind: 'conflict'; current: Course }
    /** 413. DynamoDB refused the item for its size. Nothing was written. */
    | { kind: 'tooLarge' }
    /** 403. */
    | { kind: 'forbidden' }
    /** 400, or another 4xx the protocol does not name, with the server's message. */
    | { kind: 'invalid'; message: string }
    /** 404. The request carried a revision and the course no longer exists. */
    | { kind: 'notFound' }
    /**
     * No answer, or a 5xx. The body may have been stored: a 500 can follow a PutItem that
     * DynamoDB applied. Only repeating the same body tells.
     */
    | Unavailable;

export type ListResult = { kind: 'ok'; courses: CourseSummary[] } | Unavailable;

export type DeleteResult =
    | { kind: 'deleted' }
    /** Missing, or someone else's: the server answers both alike. */
    | { kind: 'notFound' }
    /** 400: not a member course. */
    | { kind: 'invalid'; message: string }
    | { kind: 'forbidden' }
    | Unavailable;

export interface CourseGateway {
    /** Reads from the server, never from the course store. The editor needs the current revision. */
    read(ref: CourseRef): Promise<ReadResult>;

    /**
     * Replaces the whole stored course. `course.revision` is the revision the caller loaded,
     * absent for a course that was never saved. The request is safe to send twice: the server
     * accepts the same body on the same revision again, because the stored revision then is
     * the one this request computes.
     */
    write(course: Course): Promise<WriteResult>;
    writeCover(course: Course, image: string | null): Promise<WriteResult>;

    /** Member courses, drafts included: the caller's own, or an admin's pick of a member's. */
    listMember(owner?: string): Promise<ListResult>;

    /** The source owner's courses of this type, drafts included, when planning an import. */
    listImportCourses(type: string, owner: string): Promise<ListResult>;

    /** Deletes a member course. */
    remove(ref: CourseRef): Promise<DeleteResult>;
}

export function httpCourseGateway(api: CourseApi): CourseGateway {
    const gateway: CourseGateway = {
        async read(ref) {
            try {
                const { data } = await api.getCourse(ref.type, ref.id);
                return data.isBlocked
                    ? { kind: 'blocked', course: data.course }
                    : { kind: 'ok', course: data.course };
            } catch (error) {
                return readCourseRequestError(error)?.status === 404
                    ? { kind: 'notFound' }
                    : { kind: 'unavailable', error };
            }
        },

        async write(course) {
            try {
                const { data } = await api.setCourse(course);
                return { kind: 'saved', course: data };
            } catch (error) {
                const failure = writeFailure(error);
                return failure === 'unread' ? readConflict(gateway, course) : failure;
            }
        },

        async writeCover(course, image) {
            try {
                if (!api.setCourseCover) throw new Error('Course cover service unavailable');
                const { data } = await api.setCourseCover(
                    course.type,
                    course.id,
                    course.revision,
                    image,
                );
                return { kind: 'saved', course: data };
            } catch (error) {
                const failure = writeFailure(error);
                return failure === 'unread' ? readConflict(gateway, course) : failure;
            }
        },

        async listMember(owner) {
            try {
                const courses: Course[] = [];
                let startKey: string | undefined;
                do {
                    const { data } = await api.listMemberCoursePage(owner, startKey);
                    courses.push(...(data.courses ?? []));
                    startKey = data.lastEvaluatedKey || undefined;
                } while (startKey);
                return { kind: 'ok', courses: courses.map(summaryOf) };
            } catch (error) {
                return { kind: 'unavailable', error };
            }
        },

        async listImportCourses(type, owner) {
            if (type === CourseType.Member) return gateway.listMember(owner);
            try {
                const courses = await api.listCourses(type);
                return {
                    kind: 'ok',
                    courses: courses.filter((c) => c.owner === owner).map(summaryOf),
                };
            } catch (error) {
                return { kind: 'unavailable', error };
            }
        },

        async remove(ref) {
            try {
                await api.deleteCourse(ref.type, ref.id);
                return { kind: 'deleted' };
            } catch (error) {
                const answer = readCourseRequestError(error);
                switch (answer?.status) {
                    case 400:
                        return { kind: 'invalid', message: answer.message };
                    case 403:
                        return { kind: 'forbidden' };
                    case 404:
                        return { kind: 'notFound' };
                    default:
                        return { kind: 'unavailable', error };
                }
            }
        },
    };
    return gateway;
}

/** The editor's calls of the repository's course API, with the two that the context lacks. */
export function courseApiOf(api: EditorCourseApi): CourseApi {
    return {
        getCourse: api.getCourse,
        setCourse: api.setCourse,
        setCourseCover: api.setCourseCover,
        listCourses:
            api.listCourses ??
            (async (type) => (await listAdminCourses()).filter((course) => course.type === type)),
        deleteCourse,
        listMemberCoursePage,
    };
}

/** What a failed write means, or `unread` for a 409 whose body lacks the stored course. */
function writeFailure(error: unknown): WriteResult | 'unread' {
    const answer = readCourseRequestError(error);
    if (!answer || answer.status >= 500) return { kind: 'unavailable', error };
    switch (answer.status) {
        case 403:
            return { kind: 'forbidden' };
        case 404:
            return { kind: 'notFound' };
        case 409:
            return answer.course ? { kind: 'conflict', current: answer.course } : 'unread';
        case 413:
            return { kind: 'tooLarge' };
        default:
            return {
                kind: 'invalid',
                message: answer.message || `The server answered ${answer.status}.`,
            };
    }
}

/** A 409 without the stored course: the rebase needs it, so read it. */
async function readConflict(gateway: CourseGateway, course: Course): Promise<WriteResult> {
    const read = await gateway.read({ type: course.type, id: course.id });
    switch (read.kind) {
        case 'ok':
            return { kind: 'conflict', current: read.course };
        case 'blocked':
            return { kind: 'forbidden' };
        case 'notFound':
        case 'unavailable':
            return read;
        default:
            return unreachable(read);
    }
}

function unreachable(value: never): never {
    throw new Error(`Unexpected value: ${JSON.stringify(value)}`);
}

function summaryOf(course: Course): CourseSummary {
    return {
        ref: { type: course.type, id: course.id },
        name: course.name,
        audience: course.status === CourseStatus.Draft ? 'editors' : 'members',
        milestoneCount: course.milestoneCount,
        coverUrl: course.coverUrl,
        kind: course.kind,
    };
}
