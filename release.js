const fs = require('fs');
const os = require('os');
const child_process = require('child_process');

let prog = '??';
let tagName = '';
let isDryRun = false;
let vsxAlso = false;
let openVsxPat = '';
let vscePat = '';

function errExit(...args) {
    console.error(`${prog}: Error:`, ...args);
    process.exit(1);
}

function ensureGitClean() {
    const gitStatus = child_process
        .execSync('git status --short')
        .toString()
        .trim();
    if (gitStatus) {
        errExit('Uncommitted changes exist. exiting. Cannot continue');
    }
}

function isPreRelease() {
    let obj;
    const path = './package.json';
    try {
        const txt = fs.readFileSync(path);
        obj = JSON.parse(txt.toString());
    } catch (e) {
        errExit(`Could not open/read file ${path}`, e);
    }
    const version = obj.version;
    if (!version) {
        errExit(`"version" property not found in ${path}`);
    }
    const parts = version.split('.');
    const minor = parseInt(parts[1]);
    tagName = 'v' + version;
    return (minor % 2) === 1;
}

function vsceRun(pkgOnly) {
    const npx = 'npx';
    const args = [npx, 'vsce', (pkgOnly ? 'package' : 'publish')];
    if (isPreRelease()) {
        args.push('--pre-release');
        if (vsxAlso) {
            console.log(`${prog}: Note: Not publishing to open-vsx because this is a pre-release`);
            vsxAlso = false;
        }
    }
    if (!isDryRun && !pkgOnly) {
        ensureGitClean();
    }
    const envVars = pkgOnly ? {} : { VSCE_PAT: vscePat };
    runProg(args, (code) => {
        if (!pkgOnly && (code === 0)) {
            let gitCmd = ['git', 'tag', tagName];
            runProg(gitCmd, (code) => {
                if (code === 0) {
                    gitCmd = ['git', 'push', 'origin', tagName];
                    runProg(gitCmd, (code) => {
                        if (code !== 0) {
                            errExit(`Failed '${gitCmd}'`);
                        }
                    });
                } else {
                    errExit(`Failed '${gitCmd}'`);
                }
            });
            if (vsxAlso) {
                const vsxCmd = [npx, 'ovsx', 'publish', '-p', openVsxPat];
                runProg(vsxCmd, (code) => {
                    if (code !== 0) {
                        errExit(`Failed '${vsxCmd}'`);
                    }
                });
            }
        }
    }, envVars);
}

function runProg(args, cb, envVars = {}) {
    if (isDryRun) {
        args.unshift('echo');
    }
    const cmd = args.join(' ');
    const arg0 = os.platform() === 'win32' ? 'cmd.exe' : args.shift();
    if (os.platform() === 'win32') {
        args.unshift('/c');
    }
    // console.log('Executing ' + arg0 + ' ' + args.join(' '));
    const prog = child_process.spawn(arg0, args, {
        stdio: 'inherit',
        env: { ...process.env, ...envVars }
    });
    prog.on('error', (error) => {
        console.error(`Error running '${cmd}': ${error.message}`);
        if (cb) {
            cb(-1);
        }
    });
    prog.on('close', (code) => {
        if (!isDryRun) {
            console.log(`'${cmd}' ... exited with code ${code}`);
        }
        if (cb) {
            cb(code);
        }
    });
}

function run() {
    let isPkg = true;
    const [, prog, ...argv] = process.argv;
    while (argv.length) {
        switch (argv[0]) {
            case '-h':
            case '--help': {
                console.log(`Usage: node ${prog} [--dryrun] [--package] [--publish] [--vsx-also]`);
                console.log('\t--package is by default, true');
                process.exit(0);
                break;
            }
            case '--dryrun': {
                isDryRun = true;
                console.log(`${prog}: This is a dryrun`);
                break;
            }
            case '--package': {
                isPkg = true;
                break;
            }
            case '--publish': {
                if (!process.env.VSCE_CD) {
                    errExit('Environment variable VSCE_CD not found');
                }
                vscePat = process.env.VSCE_CD;
                isPkg = false;
                break;
            }
            case '--vsx-also': {
                vsxAlso = true;
                openVsxPat = process.env.OPEN_VSX_PAT;
                if (!openVsxPat) {
                    errExit('Environment variable OPEN_VSX_PAT not found');
                }
                break;
            }
            default: {
                errExit(`Unknown argument '${argv[0]}'`);
                process.exit(1);
            }
        }
        argv.shift();
    }
    if (isPkg) {
        vsxAlso = false;
    }
    vsceRun(isPkg);
}

run();
