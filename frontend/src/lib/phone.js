// Phone-layout helpers. "Phone layout" = anything narrower than Tailwind's lg (1024px): the iPhone
// app in either orientation. The desktop app's window never goes that narrow.
export const isPhoneLayout = () =>
  typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches;

// True on touch screens, where focusing an input pops the on-screen keyboard.
export const isTouch = () =>
  typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

// On a phone the page scrolls as one column, so opening something (a trade, a lesson, another
// page) should start at its top, not wherever the previous screen was scrolled to.
export function scrollMainToTop() {
  if (!isPhoneLayout()) return;
  document.querySelector('main')?.scrollTo({ top: 0, left: 0 });
}
