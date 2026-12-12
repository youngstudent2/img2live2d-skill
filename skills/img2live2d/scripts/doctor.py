"""Inspect local prerequisites without network access, paid probes or reading credentials."""
import argparse
import importlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parent.parent


def probe(command, cwd):
    try:
        run = subprocess.run(command, cwd=cwd, capture_output=True, encoding='utf8', timeout=12)
        if run.returncode == 0:
            return json.loads(run.stdout)
    except (OSError, ValueError, subprocess.TimeoutExpired):
        pass
    return {}


def readiness(project, access):
    from plan import detect_cook
    node = os.environ.get('L2D_NODE', 'node')
    runtime = probe([node, '-e', """
      let browser;
      try { browser = require('playwright-core').chromium } catch {}
      const fs=require('node:fs'), path=require('node:path');
      const paths=[process.env.CHROMIUM_PATH,browser?.executablePath(),
        '/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser',
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
      for(const root of [process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA].filter(Boolean))
        for(const rel of ['Google/Chrome/Application/chrome.exe','Microsoft/Edge/Application/msedge.exe'])
          paths.push(path.join(root,rel));
      console.log(JSON.stringify({version:process.versions.node,playwright:!!browser,
        chromium:paths.some(x=>x&&fs.existsSync(x))}));"""], project)
    modules = {}
    for name in ('numpy','PIL','scipy','cv2'):
        try:
            modules[name] = importlib.import_module(name).__version__
        except (ImportError, OSError, AttributeError):
            modules[name] = None
    fixture = ROOT / 'fixtures/mini-rig'
    missing = [key for key in ('build_mini_rig.py','inject_faults.py','master.png','atlas_0.png',
                'rig_v3.json','trajectory.json','qa_profile.json') if not (fixture/key).is_file()]
    core = probe([sys.executable, str(ROOT/'scripts/vts/moc3_eval_bridge.py'), 'detect'], project)
    backend = core.get('backend','none')
    ready = {
        'qa': bool(sys.version_info >= (3,10) and int(runtime.get('version','0').split('.')[0]) >= 22
                   and modules['numpy'] and modules['PIL'] and not missing),
        'assets': all(modules.values()),
        'cook': detect_cook(project),
        'webgl': bool(runtime.get('playwright') and runtime.get('chromium')),
        'video': bool(shutil.which('ffmpeg') and shutil.which('ffprobe')),
        'vts': backend == 'official_cubism_core',
        'generation': access != 'none',
    }
    return dict(ready=ready,python=sys.version.split()[0],node=runtime,packages=modules,
                missingFixtureFiles=missing,cubismBackend=backend,
                imageEditing=dict(model='Nano Banana 3',route=access,verified=False,
                   evidence='operator declaration only' if access!='none' else 'not declared',
                   next='Check the assistant’s image editing capability. No API calls or key inspection.'),
                install='python -m pip install -r requirements.txt (from the skill folder)')


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--project',type=Path,default=Path.cwd())
    p.add_argument('--image-access',choices=['antigravity','api','none'],default='none',
                   help='Declare an available editing tool. This does not test credentials or billing.')
    p.add_argument('--require',default='qa',help='Comma-separated capabilities: qa,assets,cook,webgl,video,vts,generation')
    args=p.parse_args()
    if not args.project.is_dir():
        p.error('Project directory not found')
    if sys.version_info < (3,10):
        p.error('Python 3.10 or newer required')
    result=readiness(args.project.resolve(), args.image_access)
    required={'qa',*(x.strip() for x in args.require.split(','))}
    unknown=required-set(result['ready'])
    if unknown:
        p.error('Unknown capability: '+','.join(sorted(unknown)))
    result['missing']=sorted(k for k in required if not result['ready'][k])
    result['passed']=not result['missing']
    print(json.dumps(result,ensure_ascii=False,indent=2))
    return int(not result['passed'])


if __name__=='__main__':
    sys.exit(main())
