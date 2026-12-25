import { readFile } from "node:fs/promises";

export const geoTiffDecoder = {
  name: "geotiff-zstd",
  setup(build) {
    build.onLoad({ filter: /[\\/]geotiff[\\/]dist-module[\\/]compression[\\/]lerc\.js$/ }, async ({ path }) => {
      const source = await readFile(path, "utf8");
      const contents = source
        .replace(/from (['"])zstddec\1/, 'from "zstddec/stream"')
        .replace("return lercData.buffer;", "return lercData.byteLength === lercData.buffer.byteLength ? lercData.buffer : lercData.slice().buffer;");

      return { contents, loader: "js" };
    });
  },
};
