/*
 * PurismCore ABI v5 Native Verification & Evaluation Harness
 * - verify <file.moc3>                   : runs csmHasMocConsistency + csmReviveMocInPlace + csmInitializeModelInPlace + csmUpdateModel, prints JSON report
 * - info <file.moc3>                     : dumps canvas, parameters, parts, drawables (counts, flags, masks, texture_no, draw_order) as JSON
 * - eval <file.moc3> <poses.txt> <out.bin> : evaluates one or more poses (ParamId=value lines separated by ---) and writes compact binary float32 vertices/opacities/orders
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#ifdef _MSC_VER
#include <malloc.h>
#endif
#include <math.h>
#include "PurismCore.h"

static void log_cb(const char *msg) {
  fprintf(stderr, "[PurismCore] %s\n", msg ? msg : "(null)");
}

static void *aligned_alloc_win(size_t align, size_t size) {
#ifdef _MSC_VER
  return _aligned_malloc(size, align);
#else
  void *p = NULL;
  if (posix_memalign(&p, align, size) != 0) return NULL;
  return p;
#endif
}

static void aligned_free_win(void *p) {
#ifdef _MSC_VER
  _aligned_free(p);
#else
  free(p);
#endif
}

static uint8_t *read_file_aligned(const char *path, size_t align, size_t *out_size) {
  FILE *f = fopen(path, "rb");
  if (!f) {
    fprintf(stderr, "Failed to open file: %s\n", path);
    return NULL;
  }
  fseek(f, 0, SEEK_END);
  long sz = ftell(f);
  fseek(f, 0, SEEK_SET);
  if (sz <= 0) {
    fclose(f);
    fprintf(stderr, "Empty or invalid file size: %ld\n", sz);
    return NULL;
  }
  uint8_t *buf = (uint8_t *)aligned_alloc_win(align, (size_t)sz);
  if (!buf) {
    fclose(f);
    return NULL;
  }
  if (fread(buf, 1, (size_t)sz, f) != (size_t)sz) {
    aligned_free_win(buf);
    fclose(f);
    return NULL;
  }
  fclose(f);
  *out_size = (size_t)sz;
  return buf;
}

static void json_str(const char *s) {
  putchar('"');
  if (s) {
    for (; *s; s++) {
      unsigned char c = (unsigned char)*s;
      if (c == '"') printf("\\\"");
      else if (c == '\\') printf("\\\\");
      else if (c < 0x20) printf("\\u%04x", c);
      else putchar(c);
    }
  }
  putchar('"');
}

static int load_moc_and_model(
    const char *path,
    uint8_t **out_moc_buf,
    csmMoc **out_moc,
    uint8_t **out_mdl_buf,
    csmModel **out_mdl,
    csmMocVersion *out_ver,
    int *out_consistent) {
  size_t sz = 0;
  uint8_t *buf = read_file_aligned(path, csmAlignofMoc, &sz);
  if (!buf) return 1;
  *out_ver = csmGetMocVersion(buf, (unsigned int)sz);
  *out_consistent = csmHasMocConsistency(buf, (unsigned int)sz);
  csmMoc *moc = csmReviveMocInPlace(buf, (unsigned int)sz);
  if (!moc) {
    fprintf(stderr, "csmReviveMocInPlace failed (version=%u consistent=%d)\n", (unsigned)*out_ver, *out_consistent);
    aligned_free_win(buf);
    return 2;
  }
  csmError merr = csmGetMocError(moc);
  if (merr != csmError_NoError) {
    fprintf(stderr, "csmGetMocError=%d (%s)\n", (int)merr, csmGetErrorString(merr));
    aligned_free_win(buf);
    return 3;
  }
  unsigned int msz = csmGetSizeofModel(moc);
  uint8_t *mbuf = (uint8_t *)aligned_alloc_win(csmAlignofModel, msz);
  if (!mbuf) {
    aligned_free_win(buf);
    return 4;
  }
  csmModel *mdl = csmInitializeModelInPlace(moc, mbuf, msz);
  if (!mdl) {
    fprintf(stderr, "csmInitializeModelInPlace failed\n");
    aligned_free_win(mbuf);
    aligned_free_win(buf);
    return 5;
  }
  csmUpdateModel(mdl);
  *out_moc_buf = buf;
  *out_moc = moc;
  *out_mdl_buf = mbuf;
  *out_mdl = mdl;
  return 0;
}

static int cmd_verify(const char *path) {
  uint8_t *moc_buf = NULL, *mdl_buf = NULL;
  csmMoc *moc = NULL;
  csmModel *mdl = NULL;
  csmMocVersion ver = 0;
  int consistent = 0;
  int rc = load_moc_and_model(path, &moc_buf, &moc, &mdl_buf, &mdl, &ver, &consistent);
  if (rc != 0) {
    printf("{\"valid\":false,\"rc\":%d,\"mocVersion\":%u,\"consistent\":%d}\n", rc, (unsigned)ver, consistent);
    return rc;
  }
  csmVector2 csz, corig;
  float ppu = 0.0f;
  csmReadCanvasInfo(mdl, &csz, &corig, &ppu);

  int n_params = csmGetParameterCount(mdl);
  int n_parts = csmGetPartCount(mdl);
  int n_draw = csmGetDrawableCount(mdl);
  const int *vcounts = csmGetDrawableVertexCounts(mdl);
  const int *icounts = csmGetDrawableIndexCounts(mdl);
  const csmVector2 **vpos = csmGetDrawableVertexPositions(mdl);
  int tot_v = 0, tot_i = 0, nan_v = 0;
  for (int i = 0; i < n_draw; i++) {
    tot_v += vcounts[i];
    tot_i += icounts[i];
    for (int k = 0; k < vcounts[i]; k++) {
      if (isnan(vpos[i][k].X) || isnan(vpos[i][k].Y) || isinf(vpos[i][k].X) || isinf(vpos[i][k].Y)) nan_v++;
    }
  }
  csmError lerr = csmGetLastError(mdl);
  printf("{\"valid\":%s,\"abiVersion\":\"0x%08x\",\"mocVersion\":%u,\"consistent\":%d,\"lastError\":%d,"
         "\"canvas\":{\"width\":%.4f,\"height\":%.4f,\"originX\":%.4f,\"originY\":%.4f,\"ppu\":%.4f},"
         "\"parameters\":%d,\"parts\":%d,\"drawables\":%d,\"totalVerts\":%d,\"totalIndices\":%d,\"nanVerts\":%d}\n",
         (consistent && lerr == csmError_NoError && nan_v == 0) ? "true" : "false",
         (unsigned)csmGetVersion(), (unsigned)ver, consistent, (int)lerr,
         csz.X, csz.Y, corig.X, corig.Y, ppu,
         n_params, n_parts, n_draw, tot_v, tot_i, nan_v);

  aligned_free_win(mdl_buf);
  aligned_free_win(moc_buf);
  return (consistent && lerr == csmError_NoError && nan_v == 0) ? 0 : 6;
}

static int cmd_info(const char *path) {
  uint8_t *moc_buf = NULL, *mdl_buf = NULL;
  csmMoc *moc = NULL;
  csmModel *mdl = NULL;
  csmMocVersion ver = 0;
  int consistent = 0;
  int rc = load_moc_and_model(path, &moc_buf, &moc, &mdl_buf, &mdl, &ver, &consistent);
  if (rc != 0) return rc;

  csmVector2 csz, corig;
  float ppu = 0.0f;
  csmReadCanvasInfo(mdl, &csz, &corig, &ppu);

  printf("{\"mocVersion\":%u,\"canvas\":{\"width\":%.4f,\"height\":%.4f,\"originX\":%.4f,\"originY\":%.4f,\"ppu\":%.4f},\"parameters\":[",
         (unsigned)ver, csz.X, csz.Y, corig.X, corig.Y, ppu);
  int np = csmGetParameterCount(mdl);
  const char **pids = csmGetParameterIds(mdl);
  const csmParameterType *ptypes = csmGetParameterTypes(mdl);
  const float *pmin = csmGetParameterMinimumValues(mdl);
  const float *pmax = csmGetParameterMaximumValues(mdl);
  const float *pdef = csmGetParameterDefaultValues(mdl);
  const int *pkc = csmGetParameterKeyCounts(mdl);
  for (int i = 0; i < np; i++) {
    if (i) putchar(',');
    printf("{\"id\":"); json_str(pids[i]);
    printf(",\"type\":%d,\"min\":%g,\"max\":%g,\"def\":%g,\"keys\":%d}",
           (int)ptypes[i], pmin[i], pmax[i], pdef[i], pkc[i]);
  }
  printf("],\"parts\":[");
  int nparts = csmGetPartCount(mdl);
  const char **part_ids = csmGetPartIds(mdl);
  const int *part_parents = csmGetPartParentPartIndices(mdl);
  for (int i = 0; i < nparts; i++) {
    if (i) putchar(',');
    printf("{\"id\":"); json_str(part_ids[i]);
    printf(",\"parent\":%d}", part_parents[i]);
  }
  printf("],\"drawables\":[");
  int nd = csmGetDrawableCount(mdl);
  const char **dids = csmGetDrawableIds(mdl);
  const csmFlags *cflags = csmGetDrawableConstantFlags(mdl);
  const int *tex = csmGetDrawableTextureIndices(mdl);
  const int *dord = csmGetDrawableDrawOrders(mdl);
  const int *rord = csmGetDrawableRenderOrders(mdl);
  const float *dopa = csmGetDrawableOpacities(mdl);
  const int *mcounts = csmGetDrawableMaskCounts(mdl);
  const int **masks = csmGetDrawableMasks(mdl);
  const int *vc = csmGetDrawableVertexCounts(mdl);
  const int *ic = csmGetDrawableIndexCounts(mdl);
  const int *pp = csmGetDrawableParentPartIndices(mdl);
  for (int i = 0; i < nd; i++) {
    if (i) putchar(',');
    printf("{\"id\":"); json_str(dids[i]);
    printf(",\"tex\":%d,\"flags\":%u,\"drawOrder\":%d,\"renderOrder\":%d,\"opacity\":%g,\"verts\":%d,\"indices\":%d,\"part\":%d,\"masks\":[",
           tex[i], (unsigned)cflags[i], dord[i], rord[i], dopa[i], vc[i], ic[i], pp[i]);
    for (int m = 0; m < mcounts[i]; m++) {
      if (m) putchar(',');
      printf("%d", masks[i][m]);
    }
    printf("]}");
  }
  printf("]}\n");

  aligned_free_win(mdl_buf);
  aligned_free_win(moc_buf);
  return 0;
}

static void reset_to_defaults(csmModel *mdl) {
  int np = csmGetParameterCount(mdl);
  const float *pdef = csmGetParameterDefaultValues(mdl);
  float *pvals = csmGetParameterValues(mdl);
  for (int i = 0; i < np; i++) pvals[i] = pdef[i];
  int nparts = csmGetPartCount(mdl);
  float *popa = csmGetPartOpacities(mdl);
  for (int i = 0; i < nparts; i++) popa[i] = 1.0f;
}

static void write_pose_frame(FILE *out, csmModel *mdl) {
  csmUpdateModel(mdl);
  int nd = csmGetDrawableCount(mdl);
  const float *dopa = csmGetDrawableOpacities(mdl);
  const int *rord = csmGetDrawableRenderOrders(mdl);
  const csmFlags *dflags = csmGetDrawableDynamicFlags(mdl);
  const int *vc = csmGetDrawableVertexCounts(mdl);
  const csmVector2 **vpos = csmGetDrawableVertexPositions(mdl);
  fwrite(dopa, sizeof(float), (size_t)nd, out);
  fwrite(rord, sizeof(int32_t), (size_t)nd, out);
  fwrite(dflags, sizeof(uint8_t), (size_t)nd, out);
  for (int i = 0; i < nd; i++) {
    fwrite(vpos[i], sizeof(float) * 2, (size_t)vc[i], out);
  }
}

static int cmd_eval(const char *moc_path, const char *poses_path, const char *out_path) {
  uint8_t *moc_buf = NULL, *mdl_buf = NULL;
  csmMoc *moc = NULL;
  csmModel *mdl = NULL;
  csmMocVersion ver = 0;
  int consistent = 0;
  int rc = load_moc_and_model(moc_path, &moc_buf, &moc, &mdl_buf, &mdl, &ver, &consistent);
  if (rc != 0) return rc;

  FILE *pf = fopen(poses_path, "r");
  if (!pf) { fprintf(stderr, "Cannot open poses file: %s\n", poses_path); return 7; }
  FILE *of = fopen(out_path, "wb");
  if (!of) { fclose(pf); fprintf(stderr, "Cannot open out file: %s\n", out_path); return 8; }

  int nd = csmGetDrawableCount(mdl);
  int np = csmGetParameterCount(mdl);
  const char **pids = csmGetParameterIds(mdl);
  float *pvals = csmGetParameterValues(mdl);
  int nparts = csmGetPartCount(mdl);
  const char **part_ids = csmGetPartIds(mdl);
  float *popa = csmGetPartOpacities(mdl);
  const int *vc = csmGetDrawableVertexCounts(mdl);

  /* Header: magic 'PEVL', uint32 pose_count (patched at end), uint32 drawable_count, uint32[nd] vcounts */
  uint32_t header[3] = { 0x4C564550u, 0u, (uint32_t)nd };
  fwrite(header, sizeof(uint32_t), 3, of);
  fwrite(vc, sizeof(int32_t), (size_t)nd, of);

  uint32_t pose_count = 0;
  int has_entries = 0;
  reset_to_defaults(mdl);
  char line[512];
  while (fgets(line, sizeof(line), pf)) {
    size_t len = strlen(line);
    while (len > 0 && (line[len - 1] == '\r' || line[len - 1] == '\n' || line[len - 1] == ' ' || line[len - 1] == '\t'))
      line[--len] = '\0';
    if (len == 0 || line[0] == '#') continue;
    if (strcmp(line, "---") == 0) {
      write_pose_frame(of, mdl);
      pose_count++;
      reset_to_defaults(mdl);
      has_entries = 0;
      continue;
    }
    has_entries = 1;
    char *eq = strchr(line, '=');
    if (!eq) continue;
    *eq = '\0';
    const char *key = line;
    float val = (float)atof(eq + 1);
    if (strncmp(key, "PART:", 5) == 0) {
      const char *part_name = key + 5;
      for (int i = 0; i < nparts; i++) {
        if (strcmp(part_ids[i], part_name) == 0) { popa[i] = val; break; }
      }
    } else {
      for (int i = 0; i < np; i++) {
        if (strcmp(pids[i], key) == 0) { pvals[i] = val; break; }
      }
    }
  }
  if (has_entries || pose_count == 0) {
    write_pose_frame(of, mdl);
    pose_count++;
  }
  fseek(of, sizeof(uint32_t), SEEK_SET);
  fwrite(&pose_count, sizeof(uint32_t), 1, of);
  fclose(of);
  fclose(pf);

  printf("{\"ok\":true,\"poses\":%u,\"drawables\":%d}\n", pose_count, nd);
  aligned_free_win(mdl_buf);
  aligned_free_win(moc_buf);
  return 0;
}

static int cmd_mesh(const char *moc_path, const char *out_path) {
  uint8_t *moc_buf = NULL, *mdl_buf = NULL;
  csmMoc *moc = NULL;
  csmModel *mdl = NULL;
  csmMocVersion ver = 0;
  int consistent = 0;
  int rc = load_moc_and_model(moc_path, &moc_buf, &moc, &mdl_buf, &mdl, &ver, &consistent);
  if (rc != 0) return rc;

  FILE *of = fopen(out_path, "wb");
  if (!of) { fprintf(stderr, "Cannot open out file: %s\n", out_path); return 8; }

  int nd = csmGetDrawableCount(mdl);
  const int *vc = csmGetDrawableVertexCounts(mdl);
  const int *ic = csmGetDrawableIndexCounts(mdl);
  const csmVector2 **uvs = csmGetDrawableVertexUvs(mdl);
  const unsigned short **idx = csmGetDrawableIndices(mdl);

  uint32_t header[2] = { 0x48534D50u, (uint32_t)nd }; /* 'PMSH' */
  fwrite(header, sizeof(uint32_t), 2, of);
  fwrite(vc, sizeof(int32_t), (size_t)nd, of);
  fwrite(ic, sizeof(int32_t), (size_t)nd, of);
  for (int i = 0; i < nd; i++) {
    fwrite(uvs[i], sizeof(float) * 2, (size_t)vc[i], of);
    fwrite(idx[i], sizeof(uint16_t), (size_t)ic[i], of);
  }
  fclose(of);

  printf("{\"ok\":true,\"drawables\":%d}\n", nd);
  aligned_free_win(mdl_buf);
  aligned_free_win(moc_buf);
  return 0;
}

int main(int argc, char **argv) {
  csmSetLogFunction(log_cb);
  if (argc < 3) {
    fprintf(stderr, "Usage: purism_harness <verify|info|mesh|eval> <file.moc3> [...]\n");
    return 1;
  }
  if (strcmp(argv[1], "verify") == 0) return cmd_verify(argv[2]);
  if (strcmp(argv[1], "info") == 0) return cmd_info(argv[2]);
  if (strcmp(argv[1], "mesh") == 0 && argc >= 4) return cmd_mesh(argv[2], argv[3]);
  if (strcmp(argv[1], "eval") == 0 && argc >= 5) return cmd_eval(argv[2], argv[3], argv[4]);
  fprintf(stderr, "Unknown command: %s\n", argv[1]);
  return 1;
}
