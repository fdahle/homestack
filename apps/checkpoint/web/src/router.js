import { createRouter, createWebHistory } from 'vue-router';
import { installAuthGuard } from './kit/api.js';
import { scrollBehavior } from './kit/util.js';

export const router = createRouter({
  history: createWebHistory(),
  scrollBehavior,
  routes: [
    { path: '/login', name: 'login', component: () => import('./views/LoginView.vue'), meta: { public: true } },
    // A game opens beside the library on a computer, in its place on the phone
    {
      path: '/',
      name: 'library',
      component: () => import('./views/LibraryView.vue'),
      children: [{ path: 'game/:id', name: 'game', component: () => import('./views/GameView.vue'), props: true }],
    },
    { path: '/add', name: 'add', component: () => import('./views/AddView.vue') },
    { path: '/steam', name: 'steam', component: () => import('./views/SteamView.vue') },
    { path: '/next', name: 'next', component: () => import('./views/NextView.vue') },
    { path: '/stats', name: 'stats', component: () => import('./views/StatsView.vue') },
    // The settings as a list, their bigger parts as pages beside it on a computer
    {
      path: '/settings',
      name: 'settings',
      component: () => import('./views/SettingsView.vue'),
      children: [
        { path: 'igdb', name: 'settings-igdb', component: () => import('./views/settings/IgdbSettings.vue') },
        { path: 'steam', name: 'settings-steam', component: () => import('./views/settings/SteamSettings.vue') },
        { path: 'account', name: 'settings-account', component: () => import('./kit/components/AccountPage.vue') },
      ],
    },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
});

installAuthGuard(router);
