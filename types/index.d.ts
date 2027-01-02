export type RobotState = 'working' | 'needs' | 'done' | 'failed' | 'resting'

/** One running session, as the dashboard server describes it. */
export type RobotSession = { id: string; /** Stays the same across restarts. */ key: string; /** The name you gave it. */ name: string | null; /** Named, but its session isn't running. */ asleep: boolean; helpers: RobotHelper[]; /** Plugins that changed since this session loaded them. */ reload: string[]; /** How full its context is, in percent; null when unknown. */ context: number | null; /** Its running queue of to-dos. */ queue: RobotQueue | null; title: string; project: string; /** The project whose own folder it runs in; null elsewhere, also where the folder has a project's name. */ home: string | null; state: RobotState; /** Its turn ended, but it waits for something else than you, such as a command in the background. */ waits: boolean; doing: string; link: string | null; step: RobotStep | null; pr: RobotPr | null; branch: string | null }

/** `current`: the task it works on; `left`: how many come after it; `note`: why it waits. */
export type RobotQueue = { current: number | null; left: number; done: number; /** When the plan limit that holds it back resets; null when none does. */ held: string | null; note: string | null }

/** A subagent at work. */
export type RobotHelper = { id: string; type: string; task: string; doing: string }

export type RobotLevel = 'high' | 'medium' | 'low'

/** An open task of the board, and the key of the robot it was given to. */
export type RobotTask = { num: number; project: string; title: string; status: 'todo' | 'doing' | 'waiting'; /** Its status, or what its robot does with it right now: `sent` until the session begins, `paused` when its turn ended with the task still open and no word why; `asks`, `waiting` and `finished` are its own word, with `why`. */ now: 'todo' | 'doing' | 'waiting' | 'asks' | 'finished' | 'sent' | 'working' | 'needs' | 'paused' | 'failed'; why: string | null; priority: RobotLevel | null; impact: RobotLevel | null; robot: string | null }

export type RobotPr = { number: number; url: string; tone: 'good' | 'busy' | 'warning' | 'critical' | 'quiet'; text: string }

export type RobotStep = { at: number; of: number; name: string; blocked: string | null }

export type RobotLimit = { pct: number; resetsAt: string; /** At this pace, epoch ms; null when it lasts. */ runsOutAt?: number | null }

export type RobotAlert = { id: number; kind: 'needs' | 'failed' | 'done' | 'limit' | 'reload'; session: string | null; text: string }

/** The server's answer to a report. */
export type RobotView = {
  sessions: RobotSession[]
  tasks: RobotTask[]
  /** Where a new session can start. */
  folders: string[]
  /** Tokens written today, all sessions. */
  today: number
  limits: { five: RobotLimit | null; week: RobotLimit | null } | null
  /** The limit that is nearly used up, if any, as the server sees it. */
  tight: (RobotLimit & { name: string }) | null
  sound: boolean
}

export type BoardStatus = 'todo' | 'doing' | 'waiting' | 'done'
export type BoardKind = 'feature' | 'fix' | 'question' | 'setup'
/** How soon it should be done (priority) or how much it changes for the people it is for (impact); null while nobody said. */
export type BoardLevel = 'high' | 'medium' | 'low'
export type BoardFilter = 'all' | BoardStatus

export type BoardTask = {
  id: string
  /** The number people use for it, #12; never reused. */
  num: number
  /** The project it is for, by the name of its folder. */
  project: string
  title: string
  note: string
  kind: BoardKind
  status: BoardStatus
  priority: BoardLevel | null
  impact: BoardLevel | null
  ref: string
  rank: number
  created: string
  done_on: string | null
}

/** A task taken off the board, kept for Undo, and when that was. */
export type BoardDeleted = { task: BoardTask; at: number }

export type BoardEffect = { id: string; kind: 'done' | 'new' | 'moved'; until: number }

declare module 'claude-code' {
  interface PluginState {
    robots: {
      view: RobotView | null
      /** Why there is no fresh view, in words for the pane; null while there is. */
      problem: string | null
      /** Pictures by "state project", as the server drew them. */
      art: Record<string, string>
      me: string
      /** The robot being named. */
      naming: string | null
      /** The project whose to-dos are open. */
      project: string | null
      /** The to-do being given to a robot. */
      giving: number | null
      showAll: boolean
      /** The to-do whose Start waits for a second yes, as the plan limit is close. */
      starting: number | null
      /** Resting robots shown in full. */
      open: string[]
      /** When this session last loaded its plugins. */
      loadedAt: number | null
      /** The id of the last prompt from the server that was submitted here. It stays over a reload, so that none runs twice. */
      took: string | null
      /** Whether the folders for a new session show. */
      opening: boolean
      /** The robot whose review is being chosen. */
      reviewing: string | null
      /** The to-do about to be removed from the board. */
      removing: number | null
      /** The robot about to be closed. */
      closing: string | null

      // the task board
      tasks: BoardTask[]
      /** What Undo can bring back, the latest first. */
      deleted: BoardDeleted[]
      /** Why the board's file can't be used; null while it can. */
      boardProblem: string | null
      /** The project the pane shows; null until one is picked. */
      boardProject: string | null
      /** The project of the folder the session started in, null outside one. */
      home: string | null
      selected: string | null
      armed: string | null
      /** The task being edited; null while none is. */
      editing: string | null
      filter: BoardFilter
      showAllDone: boolean
      effects: BoardEffect[]
      frame: number
      shown: number
      addKey: number
    }
  }
}
