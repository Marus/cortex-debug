import * as vscode from 'vscode';

const MCU_DEBUG_ID = 'mcu-debug.mcu-debug';
const MCU_DEBUG_URL = `https://marketplace.visualstudio.com/items?itemName=${MCU_DEBUG_ID}`;
const LEARN_MORE_URL = 'https://mcu-debug.github.io/mcu-debug/docs/getting-started/migrating';

const DISMISSED_KEY = 'maintenanceNotice.dismissed';
const NEXT_PROMPT_KEY = 'maintenanceNotice.nextPrompt';
const REMIND_AFTER_MS = 24 * 60 * 60 * 1000;
const DELAY_AFTER_LAUNCH_MS = 60 * 1000;

function isInstalled(): boolean {
    return !!vscode.extensions.getExtension(MCU_DEBUG_ID);
}
/**
 * Show the notice a minute after a Cortex-Debug session starts, if it is due. This way, only people who
 * use the debugger see it, and it stays out of the way while the session is starting up.
 */
export function scheduleMaintenanceNotice(context: vscode.ExtensionContext): void {
    if (isInstalled()) {
        return;
    }
    let timer: NodeJS.Timeout | undefined;
    const listener = vscode.debug.onDidStartDebugSession((session) => {
        if (timer || session.type !== 'cortex-debug') {
            return;
        }
        timer = setTimeout(() => {
            timer = undefined;      // Windows can stay open for days, so let later sessions check again
            showMaintenanceNotice(context).catch((e) => {
                console.error('showMaintenanceNotice', e);
            });
        }, DELAY_AFTER_LAUNCH_MS);
    });
    context.subscriptions.push(listener, { dispose: () => clearTimeout(timer) });
}

/**
 * Tell users that active development has moved to MCU-Debug. Following a link brings the notice right back,
 * until the user answers 'Not Now' (or closes it), which means ask again in 24 hours, or 'Don't Show Again'.
 * Never shown if MCU-Debug is installed.
 */
export async function showMaintenanceNotice(context: vscode.ExtensionContext): Promise<void> {
    const state = context.globalState;
    const snooze = () => state.update(NEXT_PROMPT_KEY, Date.now() + REMIND_AFTER_MS);

    if (isInstalled() || state.get(DISMISSED_KEY, false) || (Date.now() < state.get(NEXT_PROMPT_KEY, 0))) {
        return;
    }

    const view = 'View MCU-Debug';
    const learnMore = 'Learn More';
    const notNow = 'Not Now';
    const dontShow = 'Don\'t Show Again';
    let breakout = false;
    let interval = setInterval(() => {
        if (isInstalled()) {
            breakout = true;
            clearInterval(interval);
            interval = undefined;
        }
    }, 1000); // Check every second

    // They may install it after following a link, so check every time
    while (!isInstalled() && !breakout) {
        // Do this before waiting for an answer, so other windows don't show it as well
        await snooze();
        const choice = await vscode.window.showInformationMessage(
            'Cortex-Debug is now in maintenance-only mode (critical security fixes only). '
            + 'Active development has moved to its successor, MCU-Debug. '
            + 'You can install both side by side and switch between them at any time.',
            view, learnMore, notNow, dontShow);

        if (choice === view) {
            await openMcuDebugPage();
        } else if (choice === learnMore) {
            await vscode.env.openExternal(vscode.Uri.parse(LEARN_MORE_URL));
        } else if (choice === dontShow) {
            await state.update(DISMISSED_KEY, true);
            break;
        } else {
            await snooze();     // 'Not Now' or closed. Count the 24 hours from the answer
            break;
        }
    }
    if (interval !== undefined) {
        clearInterval(interval);
        interval = undefined;
    }
}

async function openMcuDebugPage(): Promise<void> {
    try {
        // Opens the extension's page inside VSCode, where it can be installed directly
        await vscode.commands.executeCommand('extension.open', MCU_DEBUG_ID);
    } catch {
        await vscode.env.openExternal(vscode.Uri.parse(MCU_DEBUG_URL));
    }
}
