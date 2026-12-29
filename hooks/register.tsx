import type { Register } from 'claude-code'

import { register as robots, start as startRobots } from './robots'
import { register as tasks, start as startTasks } from './tasks'

/** Two panes, one mod: the task board, and the robots that work on it. */
export const register: Register = (on, options) => {
  on('session.start', async ($, e, next) => { // here, since a mod may hook an event only once
    await startTasks($)
    await startRobots($)
    return next(e)
  })
  tasks(on, options)
  robots(on, options)
}
