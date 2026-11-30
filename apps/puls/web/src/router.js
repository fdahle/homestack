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
    { path: '/settings', name: 'settings', component: SettingsView },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
});

installAuthGuard(router);
