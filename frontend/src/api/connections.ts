import { request } from './controller.ts'
import { channelCalls, connectionCalls } from './connectionCalls.ts'

export type * from './connectionCalls.ts'

export const connectionsAPI = (user: string) => connectionCalls((path, options) => request(path, options, user))
export const channelsAPI = (user: string) => channelCalls((path, options) => request(path, options, user))
export { accessLabels, accountGrant, memoryGrant, methodLabels, pairing, refusal, replyLabels, ruleText } from './connectionCalls.ts'
