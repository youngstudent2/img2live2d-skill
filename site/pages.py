"""Generate ordinary HTML documents for both languages, with no client-side router."""
from pathlib import Path
import re

SITE = Path(__file__).resolve().parent
NAV = {
    "": ("介绍", "Home"), "demo": ("互动演示", "Demo"),
    "expressions": ("表情画廊", "Expressions"), "explorer": ("拆解实验室", "Layers"),
    "making-of": ("制作过程", "Making of"), "downloads": ("下载", "Downloads"),
}
DETAILS = {
    "expressions": ("表情画廊", "Expressions", "让小恶魔学妹在不同角度切换 16 种表情。", "Try 16 expressions at six head positions."),
    "explorer": ("拆解实验室", "Layer explorer", "逐层查看小恶魔学妹的立绘、网格和拆件。", "Explore the illustration, mesh and layers of Little Devil Kouhai."),
    "making-of": ("制作过程", "Making of", "从一张立绘到 VTube Studio 模型的七个步骤。", "Follow the seven steps from an illustration to a VTube Studio model."),
    "quality": ("动态检查", "Motion checks", "逐帧检查衣服、头发和表情的衔接。", "Step through the motion tests for clothing, hair and expressions."),
    "downloads": ("下载", "Downloads", "下载 img2live2d、小恶魔学妹模型或完整工程。", "Get the skill, model, artwork or complete project."),
    "docs": ("安装与使用", "Getting started", "把 img2live2d 装进 AI 助手，开始制作第一个模型。", "Install the skill and make your first model."),
}
LEGACY = {
    "把一张立绘变成会动的 Live2D":"From one illustration to Live2D",
    "给 AI 助手一张立绘，用 img2live2d 拆分图层、补画遮挡、绑定动作。试试小恶魔学妹的 16 种表情。":"Give your AI assistant a single illustration. Use img2live2d to separate the layers, fill in gaps and rig the character.",
    '把一张立绘<br>变成会动的 <em lang="en">Live2D</em>':'One illustration.<br>A moving <em lang="en">Live2D</em><br>character.',
    "这个 Skill 会教 AI 助手拆图、补画和绑定动作。做好的模型可以在网页和 VTube Studio 里用。":"Give your AI assistant an illustration. This skill guides it through separating layers, painting hidden areas and rigging a model for the web and VTube Studio.",
    "体验模型":"Try the demo", "下载 Skill":"Get the skill", "怎么安装和使用":"Installation guide",
    "移动鼠标或在画面上滑动，切换 16 种表情，查看 Live2D 模型的网格和拆件。":"Move the pointer, try 16 expressions and inspect the mesh and layers.",
    "移动鼠标或在画面上滑动，让她跟着你转头。":"Move the pointer or drag to turn her head.",
    "小恶魔学妹，扎着双马尾，别着红蝴蝶结":"Little Devil Kouhai with twin tails and red bows",
    "小恶魔学妹 Live2D 模型，可拖动或用方向键控制转头":"Little Devil Kouhai. Drag or use arrow keys to turn her head.",
    "小恶魔学妹":"Little Devil Kouhai", "互动演示":"Demo", "允许个人直播变现，禁止转售模型。":"Monetized personal streams allowed. No model resale.",
    "请开启 JavaScript 体验模型动作。":"Enable JavaScript to interact with the model.",
    "重新加载":"Retry", "模型显示方式":"Display", "暂停动作":"Pause motion", "重置模型":"Reset",
    "全屏查看":"Full screen", "镜头":"Camera", "全身":"Full", "半身":"Bust", "特写":"Face",
    "下载 VTS 模型":"Get VTS", "全部素材":"All files", "模型":"Live", "网格":"Mesh", "拆件":"Parts",
    "表情画廊":"Expressions", "播放全部":"Play all", "头部角度":"Head angle", "默认":"Auto",
    "正脸":"Front", "左转":"Left", "右转":"Right", "抬头":"Up", "低头":"Down",
    "切换表情":"Choose expression", "表情":"Expressions",
}

def read(file):
    return (SITE / file).read_text(encoding="utf-8")

def render(slug, en, portraits, url, repo):
    base = "../" if slug else "./"
    suffix = "index.en.html" if en else ""
    route = (slug + "/" if slug else "")
    current = {"quality":"making-of","docs":"downloads"}.get(slug, slug)
    nav = []
    for key, label in NAV.items():
        aria = ' aria-current="page"' if current==key else ''
        link = base + (key + "/" if key else "")
        nav.append(f'<a href="{link}"{aria}>{label[en]}</a>')
    if slug in DETAILS:
        spec = DETAILS[slug]
        bundle = slug if slug in ("explorer","expressions") else "guide"
        module = f'<link rel="stylesheet" href="../{bundle}.css">\n<script type="module" src="../{bundle}.js"></script>'
        src = (read("layout.html").replace("{{slug}}",slug).replace("{{title}}",spec[en])
               .replace("{{summary}}",spec[2+en]).replace("{{module}}",module)
               .replace("{{content}}",read(slug+".html")))
    else:
        src = read(route+"index.html")
    src = src.replace("{{header}}", read("header.html")).replace("{{nav}}", "\n      ".join(nav))
    for fragment in ("symbols", "backdrop"):
        text = read(fragment+".html")
        if en:
            for key in sorted(LEGACY, key=len, reverse=True):
                text = text.replace(key,LEGACY[key])
        src = src.replace("{{"+fragment+"}}",text)
    src = src.replace("{{base}}",base).replace("{{url}}",url).replace("{{repo}}",repo)
    if en:
        src = src.replace('lang="zh-CN"','lang="en"')
        if slug in ("", "demo", "expressions"):
            for key in sorted(LEGACY,key=len,reverse=True):
                src = src.replace(key,LEGACY[key])
        src = re.sub(r'href="(\.\.?/(?:[a-z-]+/)?)((?:[?#][^"]*)?)"', r'href="\1index.en.html\2"',src)
    src = re.sub(r"\{\{([^{}|\n]*)\|([^{}\n]*)\}\}",lambda m:m[1+en],src)
    src = src.replace("{{switch}}", "./" if en else "index.en.html")
    src = re.sub(r'<(?:link rel="canonical"|meta property="og:url").*?>\n?', '', src)
    src = src.replace("</head>",f'''<link rel="canonical" href="{url+route+suffix}">
<meta property="og:url" content="{url+route+suffix}">
<link rel="alternate" hreflang="zh-CN" href="{url+route}">
<link rel="alternate" hreflang="en" href="{url+route}index.en.html">
<link rel="stylesheet" href="{base}extras.css">
<script type="module" src="{base}nav.js"></script>
</head>''')
    if "{{" in src.replace("{{portraits}}",""):
        raise ValueError(f"Unresolved template token in {slug}")
    return route+(suffix or "index.html"), src.replace("{{portraits}}", portraits)
