import { GameInfo } from '@/database/game';
import {
    ALL_MY_UPLOADS_DIRECTORY_ID,
    Directory,
    DirectoryGameMetadata,
    DirectoryItem,
    DirectoryItemTypes,
    DirectoryVisibility,
    HOME_DIRECTORY_ID,
} from '@jackstenglein/chess-dojo-common/src/database/directory';
import { Semaphore } from 'async-mutex';
import { NewGame, readPgnImport } from '../courseEditor';

/**
 * A row the author checked in My Games. `place` is the row's index in each folder from the root
 * down, so sorting by it gives the order of the tree as shown. `ancestors` are the folder ids
 * above the row, the root left out.
 */
export type MyGamesPick =
    | { kind: 'folder'; id: string; name: string; place: number[]; ancestors: string[] }
    | { kind: 'game'; game: DirectoryGameMetadata; place: number[]; ancestors: string[] };

/** Why a game or folder was left out. `unloadable`: the request failed. */
export type GameProblem =
    | { kind: 'unloadable' }
    | { kind: 'unlisted' }
    | { kind: 'unreadable' }
    | { kind: 'cutShort'; readMoves: number };

export type MyGamesProblem = GameProblem & { name: string };

export interface MyGamesImport {
    /** The checked games outside checked folders, or with sections off every game. */
    loose: NewGame[];
    /** One per checked folder or subfolder that holds games, a folder before its subfolders. */
    sections: { name: string; games: NewGame[] }[];
    problems: MyGamesProblem[];
}

export type GameRead = { ok: true; games: NewGame[] } | { ok: false; problem: GameProblem };

export type MyGamesProgress =
    { phase: 'folders' } | { phase: 'games'; done: number; total: number };

export interface MyGamesSource {
    folder: (id: string) => Promise<Directory>;
    game: (game: DirectoryGameMetadata, signal?: AbortSignal) => Promise<GameRead>;
}

type GameItem = Exclude<DirectoryItem, { type: typeof DirectoryItemTypes.DIRECTORY }>;

const isFolder = (
    item: DirectoryItem,
): item is Extract<DirectoryItem, { type: typeof DirectoryItemTypes.DIRECTORY }> =>
    item.type === DirectoryItemTypes.DIRECTORY;

/** A folder's rows as the tab shows them: folders, then games, each in the folder's order, once. */
export function rowsOf(directory: Directory): DirectoryItem[] {
    const items = [...new Set(directory.itemIds)].flatMap((id) => directory.items[id] ?? []);
    return [...items.filter(isFolder), ...items.filter((item) => !isFolder(item))];
}

/**
 * All My Uploads as a folder of game rows. It is a list of the owner's games, not a stored
 * directory, so the tab builds it from the list.
 */
export function uploadsFolder(owner: string, games: GameInfo[]): Directory {
    const items: DirectoryItem[] = games.map((game) => ({
        type: DirectoryItemTypes.OWNED_GAME,
        id: `${game.cohort}/${game.id}`,
        metadata: {
            cohort: game.cohort,
            id: game.id,
            owner: game.owner,
            createdAt: game.createdAt,
            white: game.headers.White,
            black: game.headers.Black,
            whiteElo: game.headers.WhiteElo,
            blackElo: game.headers.BlackElo,
            result: game.headers.Result,
            unlisted: game.unlisted,
            date: game.date,
        },
    }));
    return {
        owner,
        id: ALL_MY_UPLOADS_DIRECTORY_ID,
        parent: HOME_DIRECTORY_ID,
        name: '',
        visibility: DirectoryVisibility.PRIVATE,
        createdAt: '',
        updatedAt: '',
        items: Object.fromEntries(items.map((item) => [item.id, item])),
        itemIds: items.map((item) => item.id),
    };
}

export function gameName(game: DirectoryGameMetadata): string {
    return `${game.white} vs ${game.black}`;
}

const gameKey = (game: DirectoryGameMetadata) => `${game.cohort}/${game.id}`;

function comparePlaces(a: number[], b: number[]): number {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
        if (a[i] !== b[i]) return a[i] - b[i];
    }
    return a.length - b.length;
}

interface FolderGames {
    name: string;
    games: DirectoryGameMetadata[];
    failed?: boolean;
}

/**
 * Reads the checked games and the games of the checked folders and their subfolders. A pick
 * inside a checked folder is left out, since the folder brings it. Nothing is cached here: the
 * source decides what to fetch again.
 */
export async function readMyGames(
    picks: MyGamesPick[],
    split: boolean,
    source: MyGamesSource,
    onProgress?: (progress: MyGamesProgress) => void,
    signal?: AbortSignal,
): Promise<MyGamesImport> {
    onProgress?.({ phase: 'folders' });
    const checked = new Set(picks.flatMap((pick) => (pick.kind === 'folder' ? [pick.id] : [])));
    const ordered = picks
        .filter((pick) => !pick.ancestors.some((id) => checked.has(id)))
        .sort((a, b) => comparePlaces(a.place, b.place));

    // Shared by every walk, so a folder reached twice, even through a cycle, is read once.
    const seen = new Set<string>();
    const walk = async (id: string, name: string): Promise<FolderGames[]> => {
        if (seen.has(id)) return [];
        seen.add(id);
        let directory: Directory;
        try {
            directory = await source.folder(id);
        } catch {
            return [{ name, games: [], failed: true }];
        }
        signal?.throwIfAborted();
        const rows = rowsOf(directory);
        const games = rows
            .filter((row): row is GameItem => !isFolder(row))
            .map((row) => row.metadata);
        const nested = await Promise.all(
            rows.filter(isFolder).map((row) => walk(row.id, row.metadata.name)),
        );
        return [{ name, games }, ...nested.flat()];
    };
    const parts = await Promise.all(
        ordered.map((pick) =>
            pick.kind === 'folder'
                ? walk(pick.id, pick.name)
                : Promise.resolve<FolderGames[]>([{ name: '', games: [pick.game] }]),
        ),
    );

    const problems: MyGamesProblem[] = [];
    const looseGames: DirectoryGameMetadata[] = [];
    const folderGames: FolderGames[] = [];
    parts.forEach((part, i) => {
        for (const folder of part) {
            if (folder.failed) problems.push({ name: folder.name, kind: 'unloadable' });
            else if (ordered[i].kind === 'game' || !split) looseGames.push(...folder.games);
            else folderGames.push(folder);
        }
    });

    const unique = new Map<string, DirectoryGameMetadata>();
    for (const game of [...looseGames, ...folderGames.flatMap((folder) => folder.games)]) {
        unique.set(gameKey(game), game);
    }
    let done = 0;
    onProgress?.({ phase: 'games', done, total: unique.size });
    const reads = new Map<string, GameRead>();
    const remaining = unique.entries();
    const readNext = async () => {
        for (const [key, game] of remaining) {
            signal?.throwIfAborted();
            reads.set(key, await source.game(game, signal));
            onProgress?.({ phase: 'games', done: ++done, total: unique.size });
        }
    };
    await Promise.all(Array.from({ length: Math.min(unique.size, PARALLEL_FETCHES) }, readNext));
    signal?.throwIfAborted();

    const gamesOf = (list: DirectoryGameMetadata[]) =>
        list.flatMap((game) => {
            const key = gameKey(game);
            const read = reads.get(key);
            if (!read) return [];
            reads.delete(key);
            if (read.ok) return read.games;
            problems.push({ ...read.problem, name: gameName(game) });
            return [];
        });
    const loose = gamesOf(looseGames);
    const sections = folderGames
        .map((folder) => ({ name: folder.name, games: gamesOf(folder.games) }))
        .filter((section) => section.games.length > 0);
    return { loose, sections, problems };
}

/** At most this many games are fetched at once. */
const PARALLEL_FETCHES = 4;

/**
 * Reads folders and games for `readMyGames`. Each is fetched once, and again after a failed
 * fetch. An undefined PGN means the game is unlisted and belongs to another author.
 */
export function createMyGamesSource(
    fetchFolder: (id: string) => Promise<Directory>,
    fetchPgn: (game: DirectoryGameMetadata) => Promise<string | undefined>,
): MyGamesSource {
    const folders = new Map<string, Promise<Directory>>();
    const folder = (id: string) => {
        const known = folders.get(id);
        if (known) return known;
        const read = fetchFolder(id);
        read.catch(() => folders.delete(id));
        folders.set(id, read);
        return read;
    };
    return { folder, game: createGameReader(fetchPgn) };
}

function createGameReader(
    fetchPgn: (game: DirectoryGameMetadata) => Promise<string | undefined>,
): MyGamesSource['game'] {
    const reads = new Map<string, Promise<GameRead>>();
    const slots = new Semaphore(PARALLEL_FETCHES);
    const load = async (game: DirectoryGameMetadata): Promise<GameRead> => {
        let pgn: string | undefined;
        try {
            pgn = await fetchPgn(game);
        } catch {
            return { ok: false, problem: { kind: 'unloadable' } };
        }
        if (pgn === undefined) return { ok: false, problem: { kind: 'unlisted' } };
        const parsed = readPgnImport(pgn);
        if (parsed.games.length) return { ok: true, games: parsed.games };
        const [problem] = parsed.problems;
        return {
            ok: false,
            problem:
                problem?.kind === 'cutShort'
                    ? { kind: 'cutShort', readMoves: problem.readMoves }
                    : { kind: 'unreadable' },
        };
    };

    return async (game, signal) => {
        const key = gameKey(game);
        const cached = reads.get(key);
        if (cached) return cached;

        const [, release] = await slots.acquire();
        try {
            // Only started reads are shared. A later selection can still request a game whose
            // earlier selection was cancelled while it waited for a slot.
            signal?.throwIfAborted();
            const started = reads.get(key);
            if (started) return await started;
            const pending = load(game);
            reads.set(key, pending);
            const result = await pending;
            if (!result.ok && result.problem.kind === 'unloadable') reads.delete(key);
            return result;
        } finally {
            release();
        }
    };
}
