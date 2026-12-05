import { createRouter, createWebHistory } from 'vue-router';
import { installAuthGuard } from './kit/api.js';
import { scrollBehavior } from './kit/util.js';
import LoginView from './views/LoginView.vue';
import TodayView from './views/TodayView.vue';
import UpcomingView from './views/UpcomingView.vue';
import ListsView from './views/ListsView.vue';
import ListView from './views/ListView.vue';
import WaitingView from './views/WaitingView.vue';
import TaskView from './views/TaskView.vue';
import SettingsView from './views/SettingsView.vue';
import NewTaskView from './views/NewTaskView.vue';

// No lazy loading: every page has to be on the device for offline use (see web/sw.js)

// A page whose tasks open beside it on a computer, in its place on the phone
const withTasks = (path, name, component) => ({
  path,
  name,
  component,
  children: [{ path: 'task/:id', name: `${name}-task`, component: TaskView, props: true }],
});

export const router = createRouter({
  history: createWebHistory(),
  scrollBehavior,
  routes: [
    { path: '/login', name: 'login', component: LoginView, meta: { public: true } },
    // /task/<id> (from a reminder or the calendar) opens beside Today
    withTasks('/', 'today', TodayView),
    withTasks('/upcoming', 'upcoming', UpcomingView),
    withTasks('/lists', 'lists', ListsView),
    withTasks('/list/:listId', 'list', ListView),
    // Waiting for something: until their day, the tasks are here and nowhere else
    withTasks('/waiting', 'waiting', WaitingView),
    // A task from what another homestack app handed over (Notizbuch's "Als Aufgabe")
    { path: '/new', name: 'new', component: NewTaskView },
    // The settings as a list, their bigger parts as pages beside it on a computer
    {
      path: '/settings',
      name: 'settings',
      component: SettingsView,
      children: [
        { path: 'areas', name: 'settings-areas', component: () => import('./views/settings/AreasSettings.vue') },
        { path: 'reminders', name: 'settings-reminders', component: () => import('./views/settings/RemindersSettings.vue') },
        { path: 'trash', name: 'settings-trash', component: () => import('./views/settings/TrashSettings.vue') },
        { path: 'calendar', name: 'settings-calendar', component: () => import('./views/settings/CalendarSettings.vue') },
        { path: 'device', name: 'settings-device', component: () => import('./views/settings/DeviceSettings.vue') },
        { path: 'account', name: 'settings-account', component: () => import('./kit/components/AccountPage.vue') },
      ],
    },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
});

installAuthGuard(router);
