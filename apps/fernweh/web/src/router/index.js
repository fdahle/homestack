import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from '../stores/auth.js'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/login', component: () => import('../views/LoginView.vue') },
    {
      path: '/',
      component: () => import('../views/MapView.vue'),
      meta: { requiresAuth: true },
      // The settings, as in every homestack app: a list with its pages beside it on a computer.
      // They lie over the map (MapView shows them), which stays loaded underneath.
      children: [
        {
          path: 'settings',
          component: () => import('../views/SettingsView.vue'),
          children: [
            { path: 'start', component: () => import('../views/settings/StartSettings.vue') },
            { path: 'map-style', component: () => import('../views/settings/StyleSettings.vue') },
            { path: 'nearby', component: () => import('../views/settings/NearbySettings.vue') },
            { path: 'trash', component: () => import('../views/settings/TrashSettings.vue') },
            { path: 'duplicates', component: () => import('../views/settings/DuplicatesSettings.vue') },
            { path: 'routing', component: () => import('../views/settings/RoutingSettings.vue') },
            { path: 'contacts', component: () => import('../views/settings/StammtischSettings.vue') },
            // Its addresses while Contacts was called Stammtisch, then People
            { path: 'stammtisch', redirect: '/settings/contacts' },
            { path: 'people', redirect: '/settings/contacts' },
            { path: 'import', component: () => import('../views/settings/ImportSettings.vue') },
            { path: 'export', component: () => import('../views/settings/ExportSettings.vue') },
            { path: 'account', component: () => import('../kit/components/AccountPage.vue') },
          ],
        },
      ],
    },
    { path: '/share/:token', component: () => import('../views/ShareView.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})

router.beforeEach(async (to) => {
  if (!to.meta.requiresAuth) return true
  const auth = useAuthStore()
  const ok = await auth.checkSession()
  // Keeps e.g. a place shared to the app (/?share_url=…) for after signing in.
  if (!ok) return to.fullPath === '/' ? '/login' : { path: '/login', query: { redirect: to.fullPath } }
})

export default router
