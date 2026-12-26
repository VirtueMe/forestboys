/** The people stationed at a Station: save them to its working copy (functions/_lib/place-stays.ts). */

import { placeStaysHandler } from '~/_lib/place-stays.ts'

export const onRequestPatch = placeStaysHandler('station')
