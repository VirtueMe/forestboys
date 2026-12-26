/**
 * The filter harness (#246): the real FilterPanel and CustomSelect with organisation colours as they are in
 * the data, dark, light and in between. The map itself needs tiles, so /map is not one of the replayed pages.
 */
import { createApp, defineComponent, h } from 'vue'
import CustomSelect from '@/components/CustomSelect.vue'
import FilterPanel from '@/components/FilterPanel.vue'
import '@/assets/main.css'

const colors: Record<string, string> = {
  Mørkeblå: '#090288', Vinrød: '#7b080e', Teal: '#047485', Grå: '#747b7e', Oliven: '#a2a00b',
  Grønn: '#0aa50a', Rosa: '#e9748b', Oransje: '#e38924', Lime: '#d6e324', Turkis: '#24e3e2',
}
const names = Object.keys(colors)
// Colours that are not `#rrggbb`: theme tokens, as the register page passes them, and the short form.
const tokens: Record<string, string> = {
  Fokus: 'var(--focus)', Mose: 'var(--moss)', Dempet: 'var(--muted)', Rav: 'var(--color-orange, #e38924)', Gul: '#ff0',
}
const active = names.filter((_, i) => i % 2 === 0)
const inactive = names.filter((_, i) => i % 2 === 1)
// Each colour once inactive and once active.
const all = [...names, ...names.map(n => `${n} valgt`)]
const allColors = Object.fromEntries(all.map(n => [n, colors[n.replace(' valgt', '')]]))
const allActive = all.filter(n => n.endsWith(' valgt'))

createApp(defineComponent({
  setup: () => () => h('main', [
    h('div', { id: 'selects', style: 'margin-left: 50%; width: 320px' }, [
      h(CustomSelect, { options: names, modelValue: active, placeholder: 'Flere', multiple: true, colorMap: colors }),
      h(CustomSelect, { options: names, modelValue: [inactive[0]], placeholder: 'En', multiple: true, colorMap: colors }),
    ]),
    // The same in a narrow box, where several values are pills.
    h('div', { style: 'margin-left: 50%; width: 240px' }, [
      h(CustomSelect, { options: names, modelValue: names, placeholder: 'Alle', multiple: true, colorMap: colors }),
      h(CustomSelect, { options: names, modelValue: names.slice(1), placeholder: 'Piller', multiple: true, colorMap: colors }),
      h(CustomSelect, {
        options: [...Object.keys(tokens), 'x'], modelValue: Object.keys(tokens), placeholder: 'Tokens',
        multiple: true, colorMap: tokens,
      }),
    ]),
    h(FilterPanel, {
      open: true, orgs: all, districts: [], orgColors: allColors, districtColors: {},
      activeOrgs: allActive, activeDistricts: [], searchText: '',
      searchInLocations: true, searchInStations: true, searchInEvents: true, searchInPeople: true,
      showLocations: true, showStations: true,
    }),
  ]),
})).mount('#harness')
