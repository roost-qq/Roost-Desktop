/**
 * The Desktop proxy hosts this same page at dsh-app://roost. Both the bot list
 * and status calls must have authenticated successfully before the shell may
 * hide its loading state. A later successful retry can complete the gate.
 */
export function createDesktopReadyReporter(parentWindow, pageLocation) {
    let botsReady = false;
    let statusReady = false;
    let sent = false;
    return {
        note(kind, ok) {
            if (kind === 'bots')
                botsReady = ok === true;
            if (kind === 'status')
                statusReady = ok === true;
            if (sent || !botsReady || !statusReady)
                return false;
            if (pageLocation.protocol !== 'dsh-app:'
                || pageLocation.hostname !== 'roost'
                || parentWindow.parent === parentWindow)
                return false;
            parentWindow.parent.postMessage({ type: 'dsh-roost-ready' }, 'dsh-app://app');
            sent = true;
            return true;
        },
    };
}
export const desktopReady = createDesktopReadyReporter(globalThis.window, globalThis.location);
