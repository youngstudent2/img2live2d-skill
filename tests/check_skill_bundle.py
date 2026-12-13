"""Test only the contents of a distribution ZIP, including playback after relocation."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile


def require(value, reason):
    if not value:
        raise ValueError(reason)


def check(archive):
    with TemporaryDirectory(prefix="l2d clean install ") as tmp:
        root=Path(tmp)
        with ZipFile(archive) as z:
            names=z.namelist()
            require(all(name.startswith("img2live2d/") and ".." not in Path(name).parts for name in names),
                    "Unexpected archive layout")
            z.extractall(root/"standalone")
        skill=root/"standalone/img2live2d"
        fixture=skill/"fixtures/mini-rig"
        # Existing repository test entry points still consume these fixture files.
        # Compare without loading project code into the clean installation.
        for name in ("master.png","atlas_0.png","rig_v3.json","qa_profile.json","trajectory.json","LICENSE"):
            def content(path):
                data=path.read_bytes()
                return data if name.endswith(".png") else data.replace(b"\r\n",b"\n")
            require(content(fixture/name)==content(Path(__file__).parent/"mini-rig"/name),
                    "Bundled fixture differs from repository sample: "+name)
        env={**os.environ, "L2D_PYTHON":sys.executable,"PYTHONUTF8":"1","PYTHONDONTWRITEBYTECODE":"1"}
        env.pop("PYTHONPATH",None)

        def run(*args, expected=0):
            p=subprocess.run(["node",skill/"scripts/l2d.mjs",*args],cwd=root,env=env,
                             text=True,capture_output=True,encoding="utf8",timeout=180)
            require(p.returncode==expected,f"{args[0]} returned {p.returncode}: {p.stderr} {p.stdout[:800]}")
            return p.stdout

        for check in ("motion_contacts", "layer_ownership"):
            subprocess.run([sys.executable, "-B", skill/"scripts"/f"test_{check}.py"],
                           cwd=root, env=env, check=True, timeout=60)
        require((skill/"requirements.txt").is_file(),"No requirements.txt")
        require(json.loads(run("doctor"))["ready"]["qa"],"QA environment not ready")
        require("6/6" in run("selftest"),"Incomplete fault injection")
        plan=json.loads(run("plan","--image",fixture/"master.png","--tier","T3",
                            "--cook","off"))
        require(plan["qaGate"]["totalTransitions"]==480,"Incomplete transition plan")
        baseline=root/"T1"
        run("init","--image",fixture/"master.png","--tier","T1","--project",baseline)
        starter=json.loads((baseline/"layers.json").read_bytes())
        require(len(starter["presets"])==6,"Missing T1 starter expressions")
        default=json.loads((baseline/"rig_spec.json").read_bytes())
        require(default["tierCatalogVersion"]==2 and default["generation"]["plannedImages"]==[14,18]
                and default["deliverables"]["vtsAtlasSize"]==2048, "Wrong T1 catalog")
        project=root/"独立项目"
        run("init","--project",project,"--fixture")
        require(json.loads(run("check-access","--project",project))["sent"]==0,"Unexpected remote access")
        require(json.loads(run("doctor","--project",project,"--require","studio,psd"))["passed"],
                "Missing export capabilities")
        handoff=json.loads(run("generate","--project",project))
        job=project/handoff["tasks"][0]["job"]
        require((job/"input.png").is_file() and (job/"request.json").is_file(),"Missing handoff files")
        require(json.loads(run("psd","--project",project))["art_layers"]==10,"Wrong PSD inventory")
        require(json.loads(run("validate-psd","--file",project/"export/model.psd","--project",project))
                ["source_verified"],"PSD does not match source")
        web=json.loads(run("build-web","--project",project))
        require(web["drivenLayers"]>0 and (project/"web/studio.js").is_file(),"Web template incomplete")
        require(json.loads(run("sweep","--rig",project/"web/rig.json","--profile",project/"qa_profile.json",
                              "--trajectory",project/"trajectory.json","--out",project/"qa"))["passed"],
                "Compiled Web mesh failed the mini-rig sweep")
        rec=root/"clip"
        run("record","--rig",fixture/"rig_v3.json","--profile",fixture/"qa_profile.json",
            "--trajectory",fixture/"trajectory.json","--out",rec)
        moved=root/"异地回放"
        rec.rename(moved)
        fixture.rename(root/"detached")
        proof=json.loads(run("replay","--recording",moved,"--out",root/"checked"))
        require(proof["matchesRecording"] and proof["frames"]==28,"Nondeterministic replay")
        require((root/"checked/report/index.html").is_file(),"Missing frame report")
        with (moved/"solved.json").open("ab") as f:
            f.write(b" ")
        run("replay","--recording",moved,"--out",root/"corrupt",expected=2)
        print(f"Standalone ZIP: {len(names)} entries, 6/6 faults, offline handoff, PSD source pixels, Web rig, "
              "480 planned pairs, 28/28 exact replay, modified input rejected")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive",type=Path)
    check(parser.parse_args().archive)
