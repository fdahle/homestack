// Where a task shows, from its three dates. The same on the devices and on the server (Start's
// overview, the morning overview), which imports this file.
//
//   due_date (+ due_time)  the reminder: when you want to do it. From that day on the task is on
//                          Today; a time pings then, a day alone comes in the morning overview.
//   deadline               when it really has to be done. Only a deadline makes a task overdue.
//   wait_until             waiting (for feedback, say): out of Today, Upcoming and the lists, in
//                          "Wartet" until that day, then back on Today.
//
// A task with none of them is "any time": on Today below the day's tasks, and in its list.

// Still waiting on `today`
export const isWaiting = (task, today) => Boolean(task.wait_until && task.wait_until > today);

// Waited and its day has come: back on Today until you tick it off or say you're done waiting
export const isBack = (task, today) => Boolean(task.wait_until && task.wait_until <= today);

export const isOverdue = (task, today) => Boolean(!task.done_at && task.deadline && task.deadline < today);

// The first day the task is about: its reminder or its deadline, whichever comes first
export function planDay(task) {
  if (task.due_date && task.deadline) return task.due_date < task.deadline ? task.due_date : task.deadline;
  return task.due_date || task.deadline || null;
}

// On Today: reminder or deadline today or earlier, or back from waiting
export function onToday(task, today) {
  if (isWaiting(task, today)) return false;
  if (isBack(task, today)) return true;
  const day = planDay(task);
  return Boolean(day && day <= today);
}

// Any time: nothing planned ahead and not waiting (a deadline ahead is fine: you can do it now)
export const isAnytime = (task, today) => !task.due_date && !isWaiting(task, today) && !onToday(task, today);

// The day Upcoming shows it under, or null when it's on Today, waiting or has no date
export const upcomingDay = (task, today) => (isWaiting(task, today) || onToday(task, today) ? null : planDay(task));

// The order inside a day or a list: most important first, then by date and time, then oldest first
export function byUrgency(a, b) {
  return (b.priority - a.priority)
    || (planDay(a) || '9999').localeCompare(planDay(b) || '9999')
    || (a.due_time || '99').localeCompare(b.due_time || '99')
    || (a.created_at || '').localeCompare(b.created_at || '');
}

// Today's order: past their deadline first, then the rest, each by urgency
export const byToday = (today) => (a, b) => isOverdue(b, today) - isOverdue(a, today) || byUrgency(a, b);
