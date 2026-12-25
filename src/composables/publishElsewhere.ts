import type { InjectionKey, Ref } from 'vue'

/**
 * True while the page has saved edits with their own «Publiser endringer» (#540): the header's «Publiser» would be refused
 * then, so it is not offered for a draft. Every new person is such a draft (#542).
 */
export const PublishElsewhereKey: InjectionKey<Readonly<Ref<boolean>>> = Symbol('publish-elsewhere')
