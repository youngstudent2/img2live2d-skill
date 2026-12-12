"""Material boundaries traced in the project's 2304 x 3456 master space."""

import cv2
import numpy as np
from scipy.interpolate import CubicSpline, PchipInterpolator


def _ramp(value, low, high):
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def _polygon(shape, points, origin):
    """Coverage at texel centres, supersampled for subpixel ink edges."""
    h, w = shape
    verts = np.asarray(points, np.float32) - origin
    high = np.zeros((h * 4, w * 4), np.uint8)
    cv2.fillPoly(high, [np.rint(verts * 4 + 1.5).astype(np.int32)], 255)
    return cv2.resize(high, (w, h), interpolation=cv2.INTER_AREA)


def restore_collar_surface(collar, clean):
    # Under the long face-framing hair, only the unlifted material contains
    # continuous painted folds. Blend into the master below the moving tips.
    view = collar[1040:1530, 700:1670]
    source = clean[1040:1530, 700:1670]
    y, x = np.mgrid[1040:1530, 700:1670]
    weight = (_ramp(x, 710, 840) * (1 - _ramp(x, 1535, 1665))
              * (1 - _ramp(y, 1400, 1495)))
    # Outer ruffle extensions have already been recovered from the master
    # where this clean plate is transparent. Transparent black donor RGB
    # would darken the extension and leave a rectangular gray edge.
    paint = (weight * source[...,3] / 255.)[...,None]
    view[...,:3] = np.rint(view[...,:3]*(1-paint) + source[...,:3]*paint).astype(np.uint8)
    # Here the outer ruffle curls *over* a visible wedge of blouse. A
    # brightness-based recovery used to attach that wedge to the lace and
    # terminate it abruptly on a horizontal scanline. Restore its true hem.
    y,x = np.mgrid[1190:1445,680:835]
    weight = _left_lace_window(x,y)
    edge = collar[1190:1445,680:835]
    seam = clean[1190:1445,680:835]
    edge[...,3] = np.rint(edge[...,3]*(1-weight)+seam[...,3]*weight)
    edge[edge[...,3]==0] = 0


def _left_lace_window(x,y):
    return (_ramp(x,684,712)*(1-_ramp(x,805,830))
            *_ramp(y,1195,1250)*(1-_ramp(y,1390,1440)))


def restore_blouse_and_lace_shadow(shirt, clean_shirt_tile, collar, shadow, master):
    # Restore the original unoccluded cloth. Extract its painted contact
    # shadow separately so that it follows the rolled lace when it moves.
    tile = np.s_[1190:1445,680:835]
    blouse = shirt[tile]
    y,x = np.mgrid[1190:1445,680:835]
    window = _left_lace_window(x,y)
    raw = clean_shirt_tile
    ink = raw[...,:3].astype(np.float32)
    weight = (window*raw[...,3]/255.)[...,None]
    blouse[...,:3] = np.rint(blouse[...,:3]*(1-weight) + ink*weight).astype(np.uint8)
    hem = collar[tile][...,3]
    distance_to_hem = cv2.distanceTransform((hem<100).astype(np.uint8),cv2.DIST_L2,5)
    in_blouse = cv2.distanceTransform((raw[...,3]>220).astype(np.uint8),cv2.DIST_L2,5)
    caster_zone = window * _ramp(in_blouse,2,6) * (1-_ramp(distance_to_hem,37,57))
    tint = np.array([104., 70., 119.],np.float32)
    absorption = ink*(1-tint/255.)
    deficit = ink-master[tile].astype(np.float32)
    contact = np.clip((deficit*absorption).sum(axis=2)
                      / np.maximum((absorption*absorption).sum(axis=2),1),0,.88)
    contact *= caster_zone * (1-hem/255.)
    contact = cv2.GaussianBlur(contact.astype(np.float32),(0,0),sigmaX=1.3)
    shade = shadow[tile]
    existing = shade[...,3].astype(np.float32)/255
    stronger = contact > existing
    shade[stronger,:3] = tint.astype(np.uint8)
    shade[...,3] = np.rint(np.maximum(existing,contact)*255).astype(np.uint8)


def collar_facing(collar):
    # Inside face of the raised collar. The shoulder bases remain behind the
    # rolled points when the chin rises and the braids swing out of the way.
    out = np.zeros_like(collar)
    tile = out[1030:1320, 930:1450]
    y, x = np.mgrid[1030:1320, 930:1450]
    outline = [(1010,1182),(1023,1172),(1044,1164),(1063,1162),(1083,1170),
               (1112,1181),(1150,1189),(1200,1191),(1244,1187),(1284,1176),
               (1311,1164),(1329,1157),(1350,1162),(1369,1177),(1380,1201),
               (1371,1231),(1338,1248),(1275,1257),(1180,1263),(1090,1255),
               (1035,1237),(1009,1213)]
    loop = np.asarray([*outline, outline[0]], np.float32)
    distance = np.r_[0, np.cumsum(np.linalg.norm(np.diff(loop,axis=0),axis=1))]
    seam = CubicSpline(distance, loop, bc_type='periodic')(np.arange(0,distance[-1],1.5))
    tile[..., 3] = _polygon(tile.shape[:2], seam, (930, 1030))
    # Sample the violet fold paint of each rolled collar tip. Interpolate the
    # same two painted edge values across the otherwise occluded inner facing.
    sample_left = collar[1182:1203, 1053:1062, :3].reshape(-1, 3)
    sample_right = collar[1174:1193, 1327:1337, :3].reshape(-1, 3)
    tone = np.median(np.vstack([sample_left, sample_right]), axis=0)
    amount = _ramp(y + 0.055 * (x - 1200), 1075, 1280)
    # Both free ends roll out toward the lapels. A dim violet seam at the
    # upper fold echoes the line on the two exposed, original front tips.
    edge = cv2.distanceTransform((tile[...,3] > 127).astype(np.uint8), cv2.DIST_L2, 5)
    rim = np.exp(-np.square(edge / 1.9))
    left_fold = np.exp(-np.square((x - 1033 + .32*(y-1160))/26))
    right_fold = np.exp(-np.square((x - 1360 - .27*(y-1160))/25))
    shade = .89 + .23*amount - .065*(left_fold+right_fold) - .2*rim
    tile[..., :3] = np.clip(tone * shade[...,None], 0, 255).astype(np.uint8)
    tile[tile[..., 3] == 0] = 0
    return out


def backing_hair_at_nape(core, side, hair_source, foreground):
    # Native rear fibers behind the neck. A higher neckline exposes hair
    # above the two rolled cloth points. Keep the underpainting within the
    # mother's opaque interior, and underneath any existing rear hair.
    x0, x1 = (895, 1225) if side == 'L' else (1190, 1515)
    y0, y1 = 900, 1345
    top = core[y0:y1,x0:x1]
    yy, xx = np.mgrid[y0:y1,x0:x1].astype(np.float32)
    u = (xx-1200)/316
    v = (yy-1092)/285
    ellipse = u*u + v*v
    shape = 1 - _ramp(ellipse, .90, 1.0)
    # Limit the shared centre to the part hidden by the actual neck.
    shape *= 1 - _ramp(xx,1200,1220) if side=='L' else _ramp(xx,1192,1215)
    shape *= foreground[y0:y1,x0:x1]
    donor_x = xx - 462 if side=='L' else xx + 320
    donor = cv2.remap(hair_source,donor_x,yy,cv2.INTER_LINEAR)
    # The matching side ponytail supplies strand direction and plum hue at
    # native scale. In the occluded nape the red fibers sit in deep shade.
    relief = donor[...,3:4].astype(np.float32)/255
    hair_rgb = donor[...,:3] * [.52,.61,.63] + [9,4,8]
    color = relief*hair_rgb + (1-relief)*[43,24,42]
    alpha = top[...,3:4].astype(np.float32)/255
    under = shape[...,None]*(1-alpha)
    total = alpha + under
    top[...,:3] = np.rint((top[...,:3]*alpha + color*under)/np.maximum(total,1e-6)).clip(0,255)
    top[...,3] = np.rint(total[...,0]*255).astype(np.uint8)


def moving_chin_shadow(face):
    # The receiver moves independently of its caster. GPU clipBy applies its
    # CURRENT silhouette. A baked outline of the neutral neck would travel
    # with the face and draw a hard, stepped second edge inside the cheek.
    out = np.zeros_like(face)
    x0,y0,x1,y1 = 520,700,1810,1510
    a = face[y0-26:y1-26,x0:x1,3].astype(np.float32)/255
    shade = cv2.GaussianBlur(a,(0,0),sigmaX=18,borderType=cv2.BORDER_CONSTANT)
    y = np.arange(y0,y1)[:,None]
    shade *= _ramp(y,710,870)
    tile = out[y0:y1,x0:x1]
    tile[...,3] = np.rint(shade*.42*255).astype(np.uint8)
    tile[...,:3] = [142,112,146]
    tile[tile[...,3]==0] = 0
    return out


def clean_neckline_shirt(shirt, collar):
    # The shirt plate includes both rolled tips and a rectangular transparent
    # neck opening. Terminate the blouse under the broad, solid collar fabric.
    tile = shirt[1050:1490, 750:1650]
    y, x = np.mgrid[1050:1490, 750:1650]
    weave_top = PchipInterpolator(
        [750, 820, 900, 975, 1060, 1140, 1220, 1305, 1370, 1440, 1520, 1590, 1650],
        [1200,1255,1300,1320,1360,1410,1456,1476,1430,1385,1330,1275,1220])(x)
    covered = collar[1050:1490, 750:1650, 3] > 32
    # Include the inside opening so that stray shirt tips cannot jut past the
    # independent front collar. Feather the transition outside the inner neck.
    zone = _ramp(x, 760, 850) * (1 - _ramp(x, 1550, 1640))
    remove = (1 - _ramp(y - weave_top, -2, 2)) * zone
    remove *= covered | ((x > 940) & (x < 1450))
    tile[..., 3] = np.rint(tile[..., 3] * (1 - remove)).astype(np.uint8)
    tile[tile[..., 3] == 0] = 0


def bare_neck(clean):
    # Preserve the plate's continuous collarbone strokes and original neck
    # silhouette. Compress its dark under-chin shading: the moving cast shadow
    # is drawn once by neck_shadow_chin_mul.
    out = clean.copy()
    tile = out[800:1540, 945:1470]
    rgb = tile[..., :3].astype(np.float32)
    y = np.arange(800, 1540)[:, None]
    base = np.array([250., 219., 210.], np.float32)
    influence = .20 + .54 * _ramp(y, 1235, 1395)
    # At a transparent edge, retain the hue of neighbouring skin rather
    # than its black matte. The opaque contour itself remains antialiased.
    dark = np.clip((205 - rgb[..., 0]) / 75, 0, 1)
    influence = influence * (1 - .81 * dark)
    tile[..., :3] = np.clip(base + (rgb - base) * influence[..., None], 0, 255).astype(np.uint8)
    tile[tile[..., 3] == 0] = 0
    return out


def collar_lace(collar_side, lace_mask):
    # Keep doubled geometry away from the inner neck and the artificial
    # left/right split. Lace exists along the hem below the navy piping.
    h, w = lace_mask.shape
    y, x = np.ogrid[:h, :w]
    trim = lace_mask & ((y > 1430) | (x < 830) | (x > 1540))
    trim &= ~((x > 1201) & (x < 1222))
    out = np.zeros_like(collar_side)
    out[trim] = collar_side[trim]
    return out


def necklace_materials(source):
    """Independent leather and two open metal contours, including hidden leather."""
    box = (1068, 1180, 1338, 1378)
    x0, y0, x1, y1 = box
    src = source[y0:y1, x0:x1]
    rgb = src[..., :3].astype(np.float32)
    h, w = src.shape[:2]
    y, x = np.mgrid[y0:y1, x0:x1]

    # Leather away from the clasp, following both side turnbacks. Exclude the
    # adjacent vertical neck outline and the two horizontal shoulder contours.
    guard = [(1092,1196),(1090,1216),(1095,1236),(1108,1251),(1129,1264),
             (1160,1277),(1193,1285),(1220,1288),(1251,1284),(1278,1272),
             (1296,1259),(1306,1243),(1311,1226),(1312,1204),(1312,1195),
             (1319,1209),(1321,1229),(1321,1245),(1316,1265),(1307,1283),
             (1290,1298),(1266,1314),(1241,1324),(1217,1326),(1190,1321),
             (1165,1316),(1139,1305),(1115,1292),(1098,1278),(1086,1261),
             (1079,1239),(1079,1219),(1082,1207)]
    leather_shape = _polygon((h,w), guard, (x0,y0))
    dark = (rgb[..., 0] < 140) & ((rgb[..., 0] - rgb[..., 2]) < 30)
    leather_pixels = (leather_shape > 0) & dark & (src[..., 3] > 100)
    # Rebuild the covered span of the strap using intact original cross sections
    # on either side. Top, bottom, and leather texture share the same local UVs.
    guides = [1204,1211,1215,1283,1289,1294]
    top, bottom = [], []
    for gx in guides:
        row = np.where(leather_pixels[:,gx-x0])[0] + y0
        top.append(float(row.min()))
        bottom.append(float(row.max()))
    col = x[0]
    t_edge = PchipInterpolator(guides, top)(np.clip(col,guides[0],guides[-1]))
    b_edge = PchipInterpolator(guides, bottom)(np.clip(col,guides[0],guides[-1]))
    y_fraction = np.clip((y - t_edge) / np.maximum(b_edge-t_edge, 1), 0, 1)
    def section(index):
        fy = top[index] + y_fraction * (bottom[index]-top[index])
        return cv2.remap(rgb, np.full_like(fy, guides[index]-x0, dtype=np.float32),
                         (fy-y0).astype(np.float32), cv2.INTER_LINEAR)
    t = _ramp(x, 1215, 1283)[..., None]
    fill = section(2) * (1-t) + section(3) * t
    blend = (_ramp(x,1213,1218) * (1 - _ramp(x,1278,1284)))
    leather = src.copy()
    leather[..., :3] = np.rint(rgb * (1-blend[...,None]) + fill * blend[...,None]).astype(np.uint8)
    # Retain antialiasing where the original painted leather meets skin.
    alpha = np.minimum(leather_shape, 255 * np.clip((163-rgb[...,0])/75,0,1))
    substitute = 255 * np.clip(np.minimum(y-t_edge+.5, b_edge-y+.5),0,1)
    leather[...,3] = np.rint(alpha*(1-blend) + substitute*blend).astype(np.uint8)

    upper = [(1217,1302),(1218,1297),(1221,1292),(1226,1288),(1234,1285),
             (1241,1286),(1243,1284),(1247,1283),(1250,1285),(1255,1282),
             (1261,1280),(1267,1280),(1272,1282),(1276,1287),(1277,1294),
             (1276,1301),(1272,1310),(1266,1318),(1259,1327),(1253,1336),
             (1249,1335),(1239,1332),(1230,1328),(1223,1323),(1219,1317),(1217,1311)]
    upper_hole = [(1230,1302),(1233,1299),(1237,1297),(1241,1298),(1245,1301),
                  (1249,1304),(1253,1302),(1256,1297),(1260,1293),(1264,1292),
                  (1267,1293),(1267,1298),(1265,1303),(1261,1309),(1256,1315),
                  (1251,1323),(1243,1320),(1236,1316),(1231,1311),(1230,1306)]
    lower = [(1227,1325),(1234,1323),(1241,1325),(1251,1329),(1261,1318),
             (1266,1313),(1271,1312),(1276,1314),(1280,1317),(1283,1322),
             (1283,1329),(1280,1336),(1275,1344),(1268,1354),(1261,1365),
             (1258,1365),(1247,1361),(1234,1356),(1226,1351),(1222,1346),
             (1221,1340),(1222,1332)]
    lower_hole = [(1231,1335),(1235,1331),(1241,1330),(1251,1335),(1254,1335),
                  (1259,1328),(1264,1323),(1269,1320),(1273,1321),(1275,1324),
                  (1274,1330),(1271,1336),(1264,1346),(1258,1355),(1248,1352),
                  (1237,1347),(1232,1343),(1230,1339)]
    def metal(outer, inner):
        a = _polygon((h,w), outer, (x0,y0))
        hole = _polygon((h,w), inner, (x0,y0))
        a = np.minimum(a, 255-hole)
        # Remove rosy skin just outside the outline without thresholding away
        # dark ink, violet silver reflections or the little black stud.
        skin = _ramp(rgb[...,0] - rgb[...,2], 24, 58) * _ramp(rgb[...,0],130,210)
        a = np.rint(a*(1-skin)).astype(np.uint8)
        result = src.copy()
        result[...,3] = np.minimum(a, src[...,3])
        return result
    ring, charm = metal(upper, upper_hole), metal(lower, lower_hole)
    # Continue the lower hoop *behind* the fixed upper heart. Only the area
    # occluded in the reference uses this small continuation. This allows the
    # lower ring to pivot while retaining its closed metal contour.
    covered = ring[...,3] > 112
    charm[covered] = 0
    cx = np.arange(1227, 1271, .25)
    cy = PchipInterpolator([1227,1231,1236,1240,1252,1259,1265,1270],
                           [1332,1327,1326,1327,1332,1323,1317,1317])(cx)
    curve = np.rint((np.column_stack((cx,cy)) - [x0,y0]) * 4 + 1.5).astype(np.int32)
    continuation = np.zeros((h*4,w*4,4),np.uint8)
    for thickness, color in [(28,(62,40,60,255)),(18,(156,132,156,255)),(8,(207,187,204,255))]:
        cv2.polylines(continuation,[curve],False,color,thickness=thickness,lineType=cv2.LINE_AA)
    continuation = cv2.resize(continuation,(w,h),interpolation=cv2.INTER_AREA)
    charm[covered] = continuation[covered]
    parts = []
    for tile in (leather, ring, charm):
        tile[tile[...,3] == 0] = 0
        out = np.zeros_like(source)
        out[y0:y1,x0:x1] = tile
        parts.append(out)
    return parts
