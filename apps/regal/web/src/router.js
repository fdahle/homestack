import { createRouter, createWebHistory } from 'vue-router';
import { installAuthGuard } from './kit/api.js';
import { scrollBehavior } from './kit/util.js';

export const router = createRouter({
  history: createWebHistory(),
  scrollBehavior,
  routes: [
    { path: '/login', name: 'login', component: () => import('./views/LoginView.vue'), meta: { public: true } },
    // A book opens beside the list on a computer, in its place on the phone
    {
      path: '/',
      name: 'library',
      component: () => import('./views/LibraryView.vue'),
      children: [{ path: 'book/:id', name: 'book', component: () => import('./views/BookView.vue'), props: true }],
    },
    // A book's Lesehilfe: a page of its own, the whole width
    { path: '/book/:id/lesehilfe', name: 'reader', component: () => import('./views/ReaderView.vue'), props: true },
    { path: '/add', name: 'add', component: () => import('./views/AddView.vue') },
    { path: '/next', name: 'next', component: () => import('./views/NextView.vue') },
    { path: '/stats', name: 'stats', component: () => import('./views/StatsView.vue') },
    // A year's review, from the stats
    { path: '/stats/:year(\\d{4})', name: 'year', component: () => import('./views/YearView.vue'), props: true },
    // The settings as a list, their bigger parts as pages beside it on a computer
    {
      path: '/settings',
      name: 'settings',
      component: () => import('./views/SettingsView.vue'),
      children: [
        { path: 'calibre', name: 'settings-calibre', component: () => import('./views/settings/CalibreSettings.vue') },
        { path: 'reader', name: 'settings-reader', component: () => import('./views/settings/ReaderSettings.vue') },
        { path: 'catalogs', name: 'settings-catalogs', component: () => import('./views/settings/CatalogSettings.vue') },
        { path: 'import', name: 'settings-import', component: () => import('./views/settings/ImportSettings.vue') },
        { path: 'account', name: 'settings-account', component: () => import('./kit/components/AccountPage.vue') },
      ],
    },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
});

installAuthGuard(router);
