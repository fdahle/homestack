import { photoUrl } from '../data';
import type { Person } from '../parser/types';
import { avatarHue, initials } from './format';

/**
 * The photo bubble on its own, for what is still drawn by hand (the person picker). The pages
 * use views/PersonBubble.vue, which draws the same. Size comes from CSS.
 */
export function bubble(person: Person): HTMLElement {
  const wrapper = document.createElement('span');
  wrapper.className = 'bubble-html';

  wrapper.style.setProperty('--avatar-h', String(avatarHue(person.id)));

  const url = photoUrl(person);
  if (url) {
    const image = document.createElement('img');
    image.src = url;
    image.alt = person.name;
    image.loading = 'lazy';
    wrapper.append(image);
  } else {
    const fallback = document.createElement('span');
    fallback.className = 'bubble-initials-html';
    fallback.textContent = initials(person);
    wrapper.append(fallback);
  }
  return wrapper;
}
