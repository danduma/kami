import { request } from './controller.ts'
import { routeCalls } from './routeCalls.ts'

export type * from './routeCalls.ts'

export const routesAPI = (user: string) => routeCalls((path, options) => request(path, options, user))
