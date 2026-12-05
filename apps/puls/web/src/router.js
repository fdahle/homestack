import { createRouter, createWebHistory } from 'vue-router';
import { installAuthGuard } from './kit/api.js';
import { scrollBehavior } from './kit/util.js';
import LoginView from './views/LoginView.vue';
import HomeView from './views/HomeView.vue';
import FoodView from './views/FoodView.vue';
import MealView from './views/MealView.vue';
import SettingsView from './views/SettingsView.vue';
import TrainingView from './views/TrainingView.vue';
import SessionView from './views/SessionView.vue';
import WeekView from './views/WeekView.vue';
import TrendsView from './views/TrendsView.vue';
import BodyView from './views/BodyView.vue';

// No lazy loading: every page has to be on the device for offline use (see web/sw.js)

export const router = createRouter({
  history: createWebHistory(),
  scrollBehavior,
  routes: [
    { path: '/login', name: 'login', component: LoginView, meta: { public: true } },
    // Heute: food and training of the day at a glance; the details are in Essen and Training
    { path: '/', name: 'today', component: HomeView },
    // Essen: a meal opens beside the day on a computer, in its place on the phone
    { path: '/food', name: 'food', component: FoodView, children: [{ path: 'meal/:id', name: 'meal', component: MealView, props: true }] },
    // Training: one tap starts a session; it opens beside the weeks on a computer
    { path: '/training', name: 'training', component: TrainingView, children: [{ path: 'session/:id', name: 'session', component: SessionView, props: true }] },
    // Woche: the week at a glance (?w=<its Monday>), the trends over months (?range=), the body
    { path: '/week', name: 'week', component: WeekView },
    { path: '/trends', name: 'trends', component: TrendsView },
    { path: '/body', name: 'body', component: BodyView },
    // The settings as a list, their bigger parts as pages beside it on a computer
    {
      path: '/settings',
      name: 'settings',
      component: SettingsView,
      children: [
        { path: 'target', name: 'settings-target', component: () => import('./views/settings/TargetSettings.vue') },
        { path: 'foods', name: 'settings-foods', component: () => import('./views/settings/FoodsSettings.vue') },
        { path: 'foods/:id', name: 'settings-food', component: () => import('./views/settings/FoodSettings.vue'), props: true },
        { path: 'sports', name: 'settings-sports', component: () => import('./views/settings/SportsSettings.vue') },
        { path: 'habits', name: 'settings-habits', component: () => import('./views/settings/HabitsSettings.vue') },
        { path: 'nudges', name: 'settings-nudges', component: () => import('./views/settings/NudgesSettings.vue') },
        { path: 'garmin', name: 'settings-garmin', component: () => import('./views/settings/GarminSettings.vue') },
        { path: 'ai', name: 'settings-ai', component: () => import('./views/settings/AiSettings.vue') },
        { path: 'device', name: 'settings-device', component: () => import('./views/settings/DeviceSettings.vue') },
        { path: 'account', name: 'settings-account', component: () => import('./kit/components/AccountPage.vue') },
      ],
    },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
});

installAuthGuard(router);
