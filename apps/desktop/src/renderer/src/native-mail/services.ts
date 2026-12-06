import {
  nativeGmail,
  nativeGmailDrafts,
  nativeGmailFollowUp,
  nativeGmailSchedule,
  nativeJmap,
} from '../jmap-native'
import type { Invoke, NativeMailServices } from './contracts'

/** The composition root supplies the transport; features consume only the service contracts. */
export function createNativeMailServices(invoke: Invoke): NativeMailServices {
  return {
    jmap: nativeJmap(invoke),
    gmail: nativeGmail(invoke),
    drafts: nativeGmailDrafts(invoke),
    schedule: nativeGmailSchedule(invoke),
    followUp: nativeGmailFollowUp(invoke),
  }
}
