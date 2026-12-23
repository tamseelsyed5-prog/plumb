/** Lets code outside React open a page. The router registers itself at the start. */
let go = (to: string): void => location.assign(to);
export const setNavigate = (fn: (to: string) => void): void => {
  go = fn;
};
export const navigateTo = (to: string): void => go(to);
