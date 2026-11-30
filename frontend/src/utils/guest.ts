// Guest mode: browse the map without an account.
//
// This is a convenience gate in the browser only. It does NOT grant any
// access on the server: suggesting services, "my suggestions" and everything
// admin still require a real login token on the backend.
//
// Stored in sessionStorage, so guest mode ends when the tab is closed.

const GUEST_KEY = 'servicefinder_guest';

/** True while this tab is browsing as a guest and nobody is logged in. */
export function isGuest(): boolean {
  try {
    return (
      sessionStorage.getItem(GUEST_KEY) === '1' &&
      !localStorage.getItem('servicefinder_access_token')
    );
  } catch {
    return false; // storage blocked: treat as not a guest
  }
}

export function enterGuestMode(): void {
  try {
    localStorage.removeItem('servicefinder_access_token');
    localStorage.removeItem('servicefinder_refresh_token');
    sessionStorage.setItem(GUEST_KEY, '1');
  } catch {
    /* storage blocked: guest mode simply won't stick */
  }
}

export function exitGuestMode(): void {
  try {
    sessionStorage.removeItem(GUEST_KEY);
  } catch {
    /* ignore */
  }
}
