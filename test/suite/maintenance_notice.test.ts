/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/no-unsafe-return */
import * as assert from 'assert';
import * as Module from 'module';

// These tests run in plain mocha, so supply just enough of the 'vscode' module
let installed = false;
let openFails = false;
let installOnOpen = false;
let answers: (string | undefined)[] = [];    // Closes the notice when it runs out
let prompts: string[][] = [];
let opened: string[] = [];
let sessionStarted: ((session: { type: string }) => void) | undefined;
const fakeVscode = {
    debug: {
        onDidStartDebugSession: (cb: typeof sessionStarted) => {
            sessionStarted = cb;
            return {
                dispose: () => {
                    sessionStarted = undefined;
                }
            };
        }
    },
    extensions: { getExtension: () => installed ? {} : undefined },
    window: {
        showInformationMessage: (...args: string[]) => {
            prompts.push(args);
            return Promise.resolve(answers.shift());
        }
    },
    commands: {
        executeCommand: (cmd: string, id: string) => {
            if (openFails) {
                return Promise.reject(new Error('no such command'));
            }
            opened.push(`${cmd}:${id}`);
            installed = installOnOpen;
            return Promise.resolve();
        }
    },
    env: {
        openExternal: (uri: string) => {
            opened.push(uri);
            return Promise.resolve(true);
        }
    },
    Uri: { parse: (s: string) => s }
};

function loadNotice() {
    const mod = Module as any;
    const origLoad = mod._load;
    mod._load = function (request: string, ...rest: any[]) {
        return request === 'vscode' ? fakeVscode : origLoad.call(this, request, ...rest);
    };
    try {
        return require('../../src/frontend/maintenance_notice');
    } finally {
        mod._load = origLoad;
    }
}

suite('Maintenance notice', () => {
    const HOUR = 60 * 60 * 1000;
    const DAY = 24 * HOUR;
    const realNow = Date.now;
    const { showMaintenanceNotice: show, scheduleMaintenanceNotice: schedule } = loadNotice();
    let now: number;
    let context: any;

    setup(() => {
        installed = false;
        openFails = false;
        installOnOpen = false;
        answers = [];
        prompts = [];
        opened = [];
        now = realNow();
        Date.now = () => now;
        const store = new Map<string, any>();
        context = {
            subscriptions: [],
            globalState: {
                get: (k: string, d: any) => store.has(k) ? store.get(k) : d,
                update: (k: string, v: any) => {
                    store.set(k, v);
                    return Promise.resolve();
                }
            }
        };
    });
    teardown(() => {
        Date.now = realNow;
    });

    test('Scheduled a minute after a cortex-debug session starts, one at a time', async () => {
        const realSetTimeout = global.setTimeout;
        const timers: { cb: () => void; ms: number }[] = [];
        (global as any).setTimeout = (cb: () => void, ms: number) => timers.push({ cb, ms });
        try {
            schedule(context);
            sessionStarted?.({ type: 'cppdbg' });
            assert.equal(timers.length, 0);
            sessionStarted?.({ type: 'cortex-debug' });
            sessionStarted?.({ type: 'cortex-debug' });
            assert.deepEqual(timers.map((t) => t.ms), [60000]);
            assert.equal(prompts.length, 0);
            timers[0].cb();
            await new Promise((resolve) => setImmediate(resolve));
            assert.equal(prompts.length, 1);

            // Same window, next day
            now += DAY;
            sessionStarted?.({ type: 'cortex-debug' });
            assert.equal(timers.length, 2);
            timers[1].cb();
            await new Promise((resolve) => setImmediate(resolve));
            assert.equal(prompts.length, 2);
        } finally {
            global.setTimeout = realSetTimeout;
        }
    });
    test('Shown again only after 24 hours', async () => {
        await show(context);
        assert.deepEqual(prompts[0].slice(1), ['View MCU-Debug', 'Learn More', 'Not Now', 'Don\'t Show Again']);
        now += 23 * HOUR;
        await show(context);
        assert.equal(prompts.length, 1);
        now += HOUR;
        await show(context);
        assert.equal(prompts.length, 2);
    });
    test('Not Now waits 24 hours', async () => {
        answers = ['Not Now'];
        await show(context);
        now += DAY - HOUR;
        await show(context);
        assert.equal(prompts.length, 1);
        now += HOUR;
        await show(context);
        assert.equal(prompts.length, 2);
    });
    test('Links prompt again right away until answered', async () => {
        answers = ['View MCU-Debug', 'Learn More', 'Learn More', 'Not Now'];
        await show(context);
        assert.equal(prompts.length, 4);
        assert.equal(opened.length, 3);
        await show(context);
        assert.equal(prompts.length, 4);
    });
    test('Stops prompting once MCU-Debug gets installed', async () => {
        answers = ['View MCU-Debug', 'Learn More'];
        installOnOpen = true;
        await show(context);
        assert.equal(prompts.length, 1);
    });
    test('Don\'t Show Again is permanent', async () => {
        answers = ['Don\'t Show Again'];
        await show(context);
        now += 365 * DAY;
        await show(context);
        assert.equal(prompts.length, 1);
    });
    test('Not shown when MCU-Debug is installed', async () => {
        installed = true;
        await show(context);
        assert.equal(prompts.length, 0);
    });
    test('Buttons open the right pages', async () => {
        answers = ['View MCU-Debug', 'Learn More'];
        await show(context);
        openFails = true;
        now += DAY;
        answers = ['View MCU-Debug'];
        await show(context);
        assert.deepEqual(opened, [
            'extension.open:mcu-debug.mcu-debug',
            'https://mcu-debug.github.io/mcu-debug/docs/getting-started/migrating',
            'https://marketplace.visualstudio.com/items?itemName=mcu-debug.mcu-debug'
        ]);
    });
});
