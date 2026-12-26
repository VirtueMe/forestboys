/** The people stationed at a Location: save them to its working copy (functions/_lib/place-stays.ts). */

import { placeStaysHandler } from '~/_lib/place-stays.ts'

export const onRequestPatch = placeStaysHandler('location')
