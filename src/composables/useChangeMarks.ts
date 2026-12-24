/** The changes an editor's page marks (#539), given by the page to whatever on it shows one. */
import { inject, provide, type InjectionKey } from 'vue'
import type { Change } from '@/utils/relationChanges.ts'

export interface ChangeMarks {
  changes(): Change[]
  /** Undo one and read the page again. Returns the message to show when refused. */
  undo(key: string): Promise<string | null>
}

const KEY: InjectionKey<ChangeMarks> = Symbol('change-marks')

export const provideChangeMarks = (marks: ChangeMarks) => provide(KEY, marks)
/** Null on a page without a working copy: nothing is marked there. */
export const useChangeMarks = () => inject(KEY, null)
