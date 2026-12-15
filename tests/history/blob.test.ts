import { expect, it, vi } from "vitest";
import { gzipSync, gunzipSync } from "node:zlib";
import { recorder } from "@/server/recorder";
import { token } from "../helpers/tokens";

vi.mock("server-only", () => ({}));
const blob = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock("@vercel/blob", () => blob);

it("loads a private checkpoint and conditions each overwrite on the previous version", async () => {
  vi.stubEnv("BLOB_STORE_ID", "test-store");
  try {
    const state = {v:1,meta:{},tokens:{},cohort:{},info:{},snapshot:null,editions:[]};
    const data = gzipSync(JSON.stringify(state));
    blob.get.mockResolvedValue({statusCode:200,blob:{etag:"old"},stream:new Response(new Uint8Array(data)).body});
    blob.put.mockResolvedValueOnce({etag:"new"}).mockResolvedValueOnce({etag:"latest"});
    const rec = await recorder();
    expect(blob.get).toHaveBeenCalledWith("solanatown/state-v1.json.gz",{access:"private",useCache:false});
    const t = token();
    const now = Date.now();
    rec.observe([t],now);
    await rec.maybeFlush(now);
    rec.observe([t],now+60_000);
    await rec.maybeFlush(now+60_000);
    expect(blob.put).toHaveBeenCalledTimes(1);
    await rec.maybeFlush(now+20*60_000);
    expect(blob.put).toHaveBeenCalledTimes(2);
    const calls = blob.put.mock.calls;
    for (const [index,etag] of ["old","new"].entries()) {
      const [path,bytes,opts] = calls[index]!;
      expect(path).toBe("solanatown/state-v1.json.gz");
      expect(opts).toMatchObject({access:"private",addRandomSuffix:false,allowOverwrite:true,ifMatch:etag});
      const saved = JSON.parse(gunzipSync(bytes).toString());
      expect(saved.tokens[t.address][2]).toBe(t.liquidityUsd);
    }
  } finally { vi.unstubAllEnvs(); }
});
