"""Initialize a character workspace and compile its shared layer manifest for WebGL."""
import argparse
from contextlib import contextmanager
from hashlib import sha256
import json
import math
from pathlib import Path
import shutil
import sys
from tempfile import TemporaryDirectory

from plan import DEFAULT_TIER, make_plan, MODES, TIERS
try:
    from PIL import Image, ImageOps
except ImportError:
    sys.exit("Install the skill dependencies with python -m pip install -r requirements.txt")

ROOT = Path(__file__).resolve().parents[1]
TEMPLATES = ROOT / "templates"
FIXTURE = ROOT / "fixtures/mini-rig"


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def save(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
                    encoding="utf-8", newline="\n")


def inventory(folder):
    # Hand-edited output is never silently replaced by a subsequent build.
    result = {}
    for path in folder.rglob("*"):
        if path.is_symlink() or not path.resolve().is_relative_to(folder.resolve()):
            raise ValueError("Linked files are not supported in generated projects")
        if path.is_file() and path != folder / "studio-build.json":
            result[path.relative_to(folder).as_posix()] = sha256(path.read_bytes()).hexdigest()
    return result


def source_inventory(project, src):
    """Bind a Studio build to its actual source files, including hidden layers."""
    names = {"layers.json", "rig_spec.json", "assets/master.png"}
    names.update(layer["file"] for layer in src["layers"])
    coverage = src.get("coverageMaster", "assets/master_rgba.png")
    if coverage:
        names.add(coverage)
    result = {}
    for name in sorted(names):
        path = project / name
        if Path(name).anchor or not path.resolve().is_relative_to(project):
            raise ValueError("Expected a project-relative source path")
        if path.is_file():
            result[path.relative_to(project).as_posix()] = sha256(path.read_bytes()).hexdigest()
    return result


@contextmanager
def staged(dest, *, rebuild=False):
    if dest.is_symlink():
        raise ValueError("Choose a regular output directory")
    dest = dest.resolve()
    if dest.exists() and not dest.is_dir():
        raise ValueError("Output is not a directory")
    dest.parent.mkdir(parents=True, exist_ok=True)

    def check():
        if dest.exists() and any(dest.iterdir()):
            marker = dest / "studio-build.json"
            if rebuild and marker.is_file() and not marker.is_symlink():
                old = read(marker)
                if old.get("format") == "img2live2d-web/1" and old["files"] == inventory(dest):
                    return
            raise ValueError(f"Destination is not empty or has local edits: {dest}. Keep it and choose a new directory.")

    check()
    with TemporaryDirectory(prefix=".l2d-stage-", dir=dest.parent) as directory:
        temp = Path(directory)
        output = temp / "output"
        output.mkdir()
        yield output
        check()
        previous = temp / "old"
        if dest.exists():
            dest.rename(previous)
        try:
            output.rename(dest)
        except BaseException:
            if previous.exists():
                previous.rename(dest)
            raise


def fixture_layers(root):
    raw = read(FIXTURE / "rig_v3.json")
    rows = []
    with Image.open(FIXTURE / "atlas_0.png") as atlas:
        for layer in raw["layers"]:
            u, v = layer["mesh"]["uvs"][:2]
            a, b = round(u * atlas.width), round(v * atlas.height)
            x, y, w, h = layer["bbox"]
            file = f"layers/{layer['id']}.png"
            atlas.crop((a,b,a+w,b+h)).save(root / file)
            drive = {"angleX":[2,0], "angleY":[0,1], "angleZ":4, "pivot":[64,64]}
            if layer["group"] == "tail":
                drive.update(angleZ=14, pivot=[67,88])
            rows.append(dict(id=layer["id"], name=layer["label"], group=layer["group"],
                             x=x,y=y,file=file,opacity=1,visible=True,drive=drive))
    return rows


def initialize(args):
    if args.fixture and args.layers_dir:
        raise ValueError("Choose either a fixture or your own aligned layers")
    with staged(args.project) as root:
        (root / "assets").mkdir()
        (root / "layers").mkdir()
        source = FIXTURE / "master.png" if args.fixture else args.image
        master = root / "assets/master.png"
        with Image.open(source) as image:
            if getattr(image,"is_animated",False):
                raise ValueError("Use one still illustration")
            image = ImageOps.exif_transpose(image).convert("RGBA")
            image.save(master)
            width, height = image.size
        options = argparse.Namespace(image=master, tier=args.tier, expressions=args.expressions,
                                     expression_count=None,expression_names=None, cook=args.cook,
                                     cook_dir=None, deliverable=args.deliverable)
        if args.fixture:
            options.expressions = options.expressions or "neutral,smile,blink"
            options.deliverable = options.deliverable or "psd+web"
        plan = make_plan(options, root)
        save(root / "rig_spec.json", plan)
        if args.fixture:
            rows = fixture_layers(root)
            shutil.copyfile(FIXTURE / "qa_profile.json", root / "qa_profile.json")
            shutil.copyfile(FIXTURE / "trajectory.json", root / "trajectory.json")
        else:
            rows = []
            paths = [master]
            if args.layers_dir:
                paths = sorted((f for f in args.layers_dir.iterdir()
                                if f.suffix.lower()==".png" and f.is_file()),key=lambda f:f.name.casefold())
                if not paths:
                    raise ValueError("No aligned PNG layers found")
            for i, path in enumerate(paths):
                key = f"layer_{i+1:03d}"
                file = f"layers/{key}.png"
                with Image.open(path) as im:
                    if im.format!="PNG" or im.is_animated or im.size != (width,height):
                        raise ValueError(f"Expected a single full-canvas PNG at {path}")
                    rgba=im.convert("RGBA")
                    if not rgba.getchannel("A").getbbox():
                        raise ValueError(f"Empty layer at {path}")
                    rgba.save(root/file)
                rows.append(dict(id=key,name=path.stem if args.layers_dir else "Reference",group="Art",
                                 file=file,x=0,y=0,opacity=1,visible=True,drive={}))
            profile = read(TEMPLATES / "qa/profile.json")
            for name, span in (("close-up",max(width,height)*0.6),("full-body",max(width,height)*1.12)):
                profile["cameras"].append(dict(id=name,label=name,spanPx=math.ceil(span),width=384,height=384,
                                               anchor=dict(layerId=rows[0]["id"],localUV=[0.5,0.5])))
            save(root / "qa_profile.json",profile)
        controls=read(TEMPLATES/"rig/controls.json")
        names=plan["expressions"]["names"]
        if names:
            # Keep custom intent. A name alone does not describe a pose.
            controls={name:controls.get(name,{}) for name in names}
        else:
            # Seed the requested count without silently binding an artist's custom
            # names to a different pose. Keep the original three fixture presets.
            controls.update(read(TEMPLATES/"rig/tier-controls.json"))
            count = plan["expressions"]["count"]
            controls = dict(list(controls.items())[:count])
        save(root / "layers.json",dict(width=width,height=height,layers=rows,presets=controls))
        plate_plan = read(TEMPLATES / "rig/plates.json")
        if args.route=="api":
            plate_plan.update(route="api",api=dict(
                endpoint="https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                model="gemini-nano-banana-3", keyEnv="NB3_API_KEY"))
        save(root / "plates.json",plate_plan)
    return dict(project=str(args.project), layers=len(rows), canvas=[width,height], tier=plan["tier"],
                referenceOnly=not args.fixture and not args.layers_dir,
                next="Review layers.json, plate prompts and QA anchors before production.")


def vector(value, n):
    return (isinstance(value,list) and len(value)==n and
            all(type(x) in (int,float) and math.isfinite(x) for x in value))


def drive_for(layer):
    drive=layer.get("drive",{})
    if not isinstance(drive,dict):
        raise ValueError("Expected a drive object")
    for k, v in drive.items():
        if k in ("angleX","angleY","pivot") and vector(v,2):
            continue
        if k in ("blink","mouth") and type(v) is bool:
            continue
        if k=="angleZ" and vector([v],1):
            continue
        if k=="lidSmile" and layer.get("role")=="lid" and vector([v],1) and 0 <= v <= .5:
            continue
        raise ValueError(f"Invalid drive {k} on {layer['id']}")
    return drive


def load_layer(project, row, canvas):
    file = Path(row["file"])
    path = (project/file).resolve(strict=True)
    if file.anchor or ".." in file.parts or ":" in str(file) or not path.is_relative_to(project):
        raise ValueError("Expected a project-relative PNG")
    x,y = row.get("x",0),row.get("y",0)
    with Image.open(path) as im:
        if im.format!="PNG" or im.is_animated or im.mode!="RGBA" or type(x)!=int or type(y)!=int:
            raise ValueError("Expected single RGBA PNG layers with integer x and y")
        if x<0 or y<0 or x+im.width>canvas[0] or y+im.height>canvas[1]:
            raise ValueError("Layer exceeds canvas: "+row["id"])
        bounds=im.getchannel("A").getbbox()
        if not bounds:
            raise ValueError("Empty layer: "+row["id"])
        return x+bounds[0],y+bounds[1],im.crop(bounds)


def atlas_plan(sizes,edge):
    # Pack by height but keep the input draw order. A one-pixel guard band
    # duplicates the border on all four sides to prevent neighbor bleed.
    pages=[]
    for i,(w,h) in sorted(enumerate(sizes),key=lambda item:item[1][1], reverse=True):
        if max(w,h)+2>edge:
            raise ValueError(f"Layer {i+1} exceeds {edge-2}px. Increase --atlas-size or split the layer.")
        fit=False
        for page in pages:
            for shelf in page["shelves"]:
                if shelf["h"]>=h+2 and shelf["x"]+w+2<=edge:
                    fit=True
                    break
            if fit:
                break
            if page["height"]+h+2<=edge:
                shelf=dict(x=0,y=page["height"],h=h+2)
                page["shelves"].append(shelf)
                page["height"]+=h+2
                fit=True
                break
        if not fit:
            shelf=dict(x=0,y=0,h=h+2)
            page=dict(width=0,height=h+2,shelves=[shelf],items=[])
            pages.append(page)
        page["items"].append((i,shelf["x"]+1,shelf["y"]+1))
        shelf["x"]+=w+2
        page["width"]=max(page["width"],shelf["x"])
    return pages

SUPPORTED_BLENDS = ("normal", "multiply", "add", "screen", "metallic")
VOWELS = ("", "closed", "A", "I", "U", "E", "O")


def _clean_str_list(value, field, owner):
    if value is None:
        return None
    if not isinstance(value, list) or not all(isinstance(x, str) and x.strip() for x in value):
        raise ValueError(f"Expected string list for {field} on {owner}")
    return list(value)


def pack(project, dest, src, edge):
    width,height=src["width"],src["height"]
    if any(type(x)!=int or x<1 for x in (width,height)):
        raise ValueError("Expected positive integer canvas dimensions")
    layers=src["layers"]
    if not isinstance(layers,list) or not layers:
        raise ValueError("Supply at least one layer")
    ids=[l["id"] for l in layers]
    if (not all(isinstance(i,str) and i.strip() and i not in ("__proto__","constructor","prototype") for i in ids)
            or len(ids)!=len(set(ids))):
        raise ValueError("Expected distinct layer IDs")
    from layer_binding import prepare, role_for, grid
    rig=[]
    rows={l["id"]:l for l in layers}
    for row in layers:
        x,y,plate=load_layer(project,row,(width,height))
        w,h=plate.size
        opacity=row.get("opacity",1)
        visible=row.get("visible",True)
        if type(visible)!=bool or not vector([opacity],1) or not 0<=opacity<=1:
            raise ValueError("Invalid visibility or opacity on "+row["id"])
        blend=row.get("blend","normal")
        if blend not in SUPPORTED_BLENDS:
            raise ValueError(f"Unsupported blend mode {blend!r} on {row['id']}")
        if row.get("side") not in (None, "L", "R"):
            raise ValueError("side should be L or R in image coordinates")
        if row.get("clipBy") is not None and not isinstance(row["clipBy"],str):
            raise ValueError("clipBy should be a layer ID")
        entry=dict(id=row["id"],label=row.get("name",row["id"]),group=row.get("group",""),
                   opacity=opacity,visible=visible,defaultVisible=visible,blend=blend,clipBy=row.get("clipBy"),
                   role=role_for(row),side=row.get("side"),
                   bbox=[x,y,w,h],drive=drive_for(row))
        if "depth" in row and row["depth"] is not None:
            if not vector([row["depth"]],1) or not 0<=row["depth"]<=2.5:
                raise ValueError("depth must be in [0, 2.5] on "+row["id"])
            entry["depth"]=float(row["depth"])
        if "showIn" in row and row["showIn"] is not None:
            entry["showIn"]=_clean_str_list(row["showIn"],"showIn",row["id"])
        if "hideIn" in row and row["hideIn"] is not None:
            entry["hideIn"]=_clean_str_list(row["hideIn"],"hideIn",row["id"])
        if "toggleGroup" in row and row["toggleGroup"] is not None:
            if not isinstance(row["toggleGroup"],str) or not row["toggleGroup"].strip():
                raise ValueError("Invalid toggleGroup on "+row["id"])
            entry["toggleGroup"]=row["toggleGroup"]
        if "seeThrough" in row and row["seeThrough"] is not None:
            if not vector([row["seeThrough"]],1) or not 0<=row["seeThrough"]<=1:
                raise ValueError("seeThrough must be in [0, 1] on "+row["id"])
            entry["seeThrough"]=float(row["seeThrough"])
        if "tint" in row and row["tint"] is not None:
            if not vector(row["tint"],3) or not all(0<=c<=2 for c in row["tint"]):
                raise ValueError("tint must be [r,g,b] in [0,2] on "+row["id"])
            entry["tint"]=[float(c) for c in row["tint"]]
        if "specular" in row and row["specular"] is not None:
            if not isinstance(row["specular"],dict):
                raise ValueError("specular must be an object on "+row["id"])
            entry["specular"]=dict(row["specular"])
        if "jelly" in row and row["jelly"] is not None:
            jv=row["jelly"]
            if type(jv) is bool:
                entry["jelly"]=1.0 if jv else 0.0
            elif vector([jv],1) and 0<=jv<=3:
                entry["jelly"]=float(jv)
            else:
                raise ValueError("Invalid jelly on "+row["id"])
        if "vowel" in row and row["vowel"] is not None:
            if row["vowel"] not in VOWELS or not row["vowel"]:
                raise ValueError("vowel must be one of closed/A/I/U/E/O on "+row["id"])
            entry["vowel"]=row["vowel"]
        if "inverseClipBy" in row and row["inverseClipBy"] is not None:
            if not isinstance(row["inverseClipBy"],str):
                raise ValueError("inverseClipBy should be a layer ID on "+row["id"])
            entry["inverseClipBy"]=row["inverseClipBy"]
        rig.append(entry)
        del plate
    def source(layer):
        return load_layer(project,rows[layer["id"]],(width,height))[2]
    binding,rig,generated=prepare(project,src,rig,source)
    from skeleton_binding import Attachments
    attachments = Attachments(src, rig, source, binding['head'])
    sizes=[generated[l["id"]].size if l["id"] in generated else l["bbox"][2:] for l in rig]
    textures=[]
    for page in atlas_plan(sizes,edge):
        W,H=page["width"],page["height"]
        texture=Image.new("RGBA",(W,H))
        for i,u,v in page["items"]:
            layer=rig[i]
            if layer["id"] in generated:
                im=generated[layer["id"]]
            else:
                x,y,im=load_layer(project,rows[layer["id"]],(width,height))
                if layer["bbox"]!=[x,y,*im.size]:
                    raise ValueError("Layer changed while packing. Rebuild from a stable source.")
            w,h=im.size
            texture.paste(im,(u,v))
            texture.paste(im.crop((0,0,1,h)),(u-1,v))
            texture.paste(im.crop((w-1,0,w,h)),(u+w,v))
            texture.paste(texture.crop((u-1,v,u+w+1,v+1)),(u-1,v-1))
            texture.paste(texture.crop((u-1,v+h-1,u+w+1,v+h)),(u-1,v+h))
            layer.update(atlas=len(textures), mesh=grid(layer,u,v,w,h,W,H,binding["head"],
                         chain=attachments.wants_chain(layer), pins=attachments.pins.get(layer['id'], ())))
        name=f"atlas_{len(textures)}.png"
        texture.save(dest/name)
        textures.append(name)
    if attachments.enabled:
        from auto_rig import build_skeleton
        skeleton = build_skeleton(rig, source, src, binding['warnings'])
        skeleton['glues'] = attachments.compile()
        if skeleton['chains'] or skeleton['glues']:
            binding['skeleton'] = skeleton
    return dict(canvasSize=[width,height],atlases=textures,layers=rig,binding=binding)


def build_web(args):
    project=args.project.resolve(strict=True)
    dest=project/"web"
    src=read(project/"layers.json")
    sources=source_inventory(project,src)
    defaults=read(TEMPLATES/"rig/controls.json")
    presets=src.get("presets",defaults)
    if not isinstance(presets,dict) or not presets:
        raise ValueError("Supply a map of named presets")
    # Migrate only exact v1 factory presets. Keep custom expression values.
    legacy={
        "smile":dict(angleX=.28,angleY=.06,angleZ=-.18,blink=.14,mouth=.42),
        "blink":dict(angleX=-.15,angleY=.12,angleZ=.06,blink=1,mouth=0)
    }
    signed={"angleX","angleY","angleZ","gazeX","gazeY","bodyX","bodyY","bodyZ","bodyLeanZ","browY","browAngle","mouthForm"}
    unit_ext={"blink","blinkL","blinkR","mouth","smile","eyeSmile","eyeSmileL","eyeSmileR","cheekPuff","blush","starry","tears","gloom","jelly","seeThrough"}
    scaled_ext={"eyeScale","pupilScale","mouthWidth"}
    for name,fields in presets.items():
        if not name.strip() or not isinstance(fields,dict):
            raise ValueError("Invalid preset "+name)
        for key,value in fields.items():
            if key=="vowel":
                if not isinstance(value,str) or value not in VOWELS:
                    raise ValueError(f"Invalid control {name}.{key}")
                continue
            if key in signed:
                ok=vector([value],1) and -1<=value<=1
            elif key in unit_ext:
                ok=vector([value],1) and 0<=value<=1
            elif key in scaled_ext:
                ok=vector([value],1) and 0.3<=value<=2.0
            else:
                ok=False
            if not ok:
                raise ValueError(f"Invalid control {name}.{key}")
        if name in legacy and fields==legacy[name]:
            presets[name]=defaults[name]
    solver_mode=src.get("solver","v3")
    if solver_mode not in ("v3","legacy"):
        raise ValueError(f"Invalid solver mode {solver_mode!r}; expected 'v3' or 'legacy'")
    spec=read(project/"rig_spec.json") if (project/"rig_spec.json").exists() else {}
    with staged(dest,rebuild=True) as root:
        shutil.copytree(TEMPLATES/"web-studio",root,dirs_exist_ok=True)
        from studio_original import install_runtime
        install_runtime(root,project)
        if not all((root/name).is_file() for name in ("index.html","studio.js","binding.js","styles.css")):
            raise ValueError("Incomplete Web Studio installation")
        shutil.copyfile(ROOT/"scripts/motion_capture.js",root/"motion_capture.js")
        rig=pack(project,root,src,args.atlas_size)
        rig.update(presets=presets,motionRange=spec.get("motionRange",{}),
                   name=str(src.get("name") or "Live2D"),tier=spec.get("tier",""),solver=solver_mode)
        for opt_key in ("toggles","expressionLayers","headOcclusion","seeThrough","anchors"):
            if opt_key in src and src[opt_key] is not None:
                rig[opt_key]=src[opt_key]
        save(root/"rig.json",rig)
        if sources!=source_inventory(project,src):
            raise ValueError("Source files changed during build. Rebuild from a stable project.")
        save(root/"studio-build.json",dict(format="img2live2d-web/1",files=inventory(root),sourceHashes=sources))
    skeleton=rig["binding"].get("skeleton", {})
    chains={c["layer"]:len(c["points"])-1 for c in skeleton.get("chains", [])}
    return dict(project=str(project),directory=str(dest),entry="index.html",layers=len(rig["layers"]),
                boneSegments=chains,gluePairs=sum(len(g["pairs"]) for g in skeleton.get("glues", [])),
                atlases=len(rig["atlases"]),presets=list(presets),
                unboundPresets=[k for k,v in presets.items() if not v and k!="neutral"],
                bindingWarnings=rig["binding"]["warnings"],
                generatedLayers=sum(1 for l in rig["layers"] if l.get("generated")),
                drivenLayers=sum(layer["id"] in chains or (rig["binding"]["head"] is not None and layer["role"]!="custom")
                                 or any(any(v) if isinstance(v,list) else bool(v)
                                     for k,v in layer["drive"].items() if k!="pivot") for layer in rig["layers"]))


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    commands=parser.add_subparsers(dest="command",required=True)
    init=commands.add_parser("init",help="Start a project from an illustration or the offline test fixture.")
    init.add_argument("--project",required=True,type=Path)
    mode=init.add_mutually_exclusive_group(required=True)
    mode.add_argument("--image",type=Path)
    mode.add_argument("--fixture",action="store_true")
    init.add_argument("--layers-dir",type=Path,help="Full-canvas PNG layers in filename order, back to front.")
    init.add_argument("--tier",type=str.upper,choices=TIERS,default=DEFAULT_TIER)
    init.add_argument("--route",choices=("antigravity","api"),default="antigravity",
                      help="Configure image editing without sending a request.")
    init.add_argument("--deliverable",choices=MODES)
    init.add_argument("--expressions")
    init.add_argument("--cook",choices=("auto","on","off"),default="auto")
    build=commands.add_parser("build-web",help="Compile layers.json and its drives into a local WebGL2 preview.")
    build.add_argument("--project",required=True,type=Path)
    build.add_argument("--atlas-size",type=int,choices=(256,512,1024,2048,4096,8192),default=8192)
    args=parser.parse_args()
    try:
        result=initialize(args) if args.command=="init" else build_web(args)
        print(json.dumps(result,ensure_ascii=False,allow_nan=False))
    except (OSError,ValueError,TypeError,KeyError,AttributeError,OverflowError) as exc:
        parser.error(str(exc))


if __name__=="__main__":
    main()
