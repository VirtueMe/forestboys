import { createRouter, createWebHistory } from 'vue-router'
import HomeView      from '../pages/HomeView.vue'
import MapView       from '../pages/MapView.vue'
import EventsView    from '../pages/EventsView.vue'
import StationsView  from '../pages/StationsView.vue'
import StationDetail from '../pages/StationDetail.vue'
import LocationDetail from '../pages/LocationDetail.vue'
import EquipmentDetail from '../pages/EquipmentDetail.vue'
import PeopleView    from '../pages/PeopleView.vue'
import PersonDetail  from '../pages/PersonDetail.vue'
import TransportView   from '../pages/TransportView.vue'
import TransportDetail from '../pages/TransportDetail.vue'
import OutlinesView  from '../pages/OutlinesView.vue'
import OutlineDetail from '../pages/OutlineDetail.vue'
import AdminOutlineNewView from '../pages/AdminOutlineNewView.vue'
import RegistreView  from '../pages/RegistreView.vue'
import AboutView     from '../pages/AboutView.vue'
import OrganizationDetail from '../pages/OrganizationDetail.vue'
import DistrictDetail     from '../pages/DistrictDetail.vue'
import SourceDetail       from '../pages/SourceDetail.vue'
import ChangelogView from '../pages/ChangelogView.vue'
import AccessView    from '../pages/AccessView.vue'
import NotFoundView  from '../pages/NotFoundView.vue'
import ReviewView    from '../pages/ReviewView.vue'
import AdminQualityLinksView from '../pages/AdminQualityLinksView.vue'
import AdminQualityActivityView from '../pages/AdminQualityActivityView.vue'
import AdminQualityHtmlView from '../pages/AdminQualityHtmlView.vue'
import { ensureUser } from '../composables/useAuth.ts'

// Admin routes are lazy-loaded so their chunks (including @portabletext/editor,
// react, spdx-license-ids, etc.) never ship to public visitors.
const AdminLayout              = () => import('../pages/AdminLayout.vue')
const AdminPagesView           = () => import('../pages/AdminPagesView.vue')
const AdminSourcesView         = () => import('../pages/AdminSourcesView.vue')
const AdminSearchView         = () => import('../pages/AdminSearchView.vue')
const AdminRanksView           = () => import('../pages/AdminRanksView.vue')
const AdminRolesView           = () => import('../pages/AdminRolesView.vue')
const AdminChangelogView       = () => import('../pages/AdminChangelogView.vue')
const AdminDeletedView         = () => import('../pages/AdminDeletedView.vue')
const AdminSiteView            = () => import('../pages/AdminSiteView.vue')
const AdminUsersView           = () => import('../pages/AdminUsersView.vue')
const AdminProposalListView    = () => import('../pages/AdminProposalListView.vue')
const AdminProposalBundleView  = () => import('../pages/AdminProposalBundleView.vue')
const AdminProposalArchiveView = () => import('../pages/AdminProposalArchiveView.vue')
const AdminAnalysisRunsView = () => import('../pages/AdminAnalysisRunsView.vue')
const AdminAnalysisOutlineRunsView = () => import('../pages/AdminAnalysisOutlineRunsView.vue')
const AdminProposalArchivedBundleView = () => import('../pages/AdminProposalArchivedBundleView.vue')
const AdminProposalEntityPreview = () => import('../pages/AdminProposalEntityPreview.vue')

const MAP_PARAMS = ['lat', 'lng', 'z', 'orgs', 'dists', 'q', 'si']

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    { path: '/',                        component: HomeView },
    { path: '/map',                     component: MapView },
    { path: '/map/:slug/:child?',       component: MapView },
    { path: '/events',                  component: EventsView },
    { path: '/events/:slug',            component: EventsView },
    // Redirects — old URL shapes
    { path: '/event/:slug/:child?', redirect: to => ({
      path: `/events/${[to.params.slug].flat()[0]}${to.params.child ? `/${[to.params.child].flat()[0]}` : ''}`,
      query: to.query,
    })},
    { path: '/directory', redirect: '/events' },
    { path: '/stations',                component: StationsView },
    { path: '/station/:slug',           component: StationDetail },
    { path: '/location/:slug',          component: LocationDetail },
    { path: '/equipment/:slug',         component: EquipmentDetail },
    { path: '/people',                  component: PeopleView },
    { path: '/person/:slug/:child?',    component: PersonDetail },
    { path: '/transport',               component: TransportView },
    { path: '/transport/:slug/:child?', component: TransportDetail },
    { path: '/outlines',                component: OutlinesView },
    { path: '/outlines/new',            component: AdminOutlineNewView },
    { path: '/outlines/:slug',          component: OutlineDetail },
    { path: '/organization/:slug',      component: OrganizationDetail },
    { path: '/district/:slug',           component: DistrictDetail },
    { path: '/source/:slug',             component: SourceDetail },
    { path: '/registre',               component: RegistreView },
    { path: '/about',                   component: AboutView },
    { path: '/endringslogg',            component: ChangelogView },
    { path: '/access',                  component: AccessView },
    {
      path:     '/admin',
      component: AdminLayout,
      meta:     { requiresAdmin: true },
      redirect: '/admin/pages/home',
      children: [
        { path: 'pages',                redirect: '/admin/pages/home' },
        { path: 'pages/:slug',          component: AdminPagesView },
        { path: 'search',               component: AdminSearchView },
        { path: 'sources',              component: AdminSourcesView },
        { path: 'ranks',                component: AdminRanksView },
        { path: 'roles',                component: AdminRolesView },
        { path: 'users',                component: AdminUsersView },
        { path: 'changelog',            component: AdminChangelogView },
        { path: 'deleted',              component: AdminDeletedView },
        { path: 'site',                 component: AdminSiteView },
        { path: 'review',                                    component: ReviewView },
        { path: 'quality',                                   redirect: '/admin/quality/links' },
        { path: 'quality/links',                             component: AdminQualityLinksView },
        { path: 'quality/html',                              component: AdminQualityHtmlView },
        { path: 'quality/activity',                          component: AdminQualityActivityView },
        { path: 'proposals',                                 component: AdminProposalListView },
        { path: 'proposals/archive',                         component: AdminProposalArchiveView },
        { path: 'proposals/archive/:bundleId',                component: AdminProposalArchivedBundleView },
        { path: 'proposals/runs',                            component: AdminAnalysisRunsView },
        { path: 'proposals/runs/:slug',                      component: AdminAnalysisOutlineRunsView },
        { path: 'proposals/:bundleId',                       component: AdminProposalBundleView },
        { path: 'proposals/:bundleId/preview/:kind/:slug',   component: AdminProposalEntityPreview },
      ],
    },
    { path: '/:pathMatch(.*)*',        component: NotFoundView },
  ],
})

router.beforeEach(async (to, from) => {
  const leavingMap = from.path.startsWith('/map')
  const enteringMap = to.path.startsWith('/map')
  if (leavingMap && !enteringMap && MAP_PARAMS.some(k => k in to.query)) {
    const query = { ...to.query }
    for (const k of MAP_PARAMS) delete query[k]
    return { ...to, query }
  }

  if (to.meta.requiresAdmin) {
    const user = await ensureUser()
    if (user?.role !== 'admin') return { path: '/access', query: { next: to.fullPath } }
  }
})

export default router
