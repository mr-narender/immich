# Builds @immich/native-core, the server's Rust image addon, for DSM 7.2.
# Context: the Immich source tree. Output: the package's dist/, with every shared
# library the addon needs beside it.
#
# Debian 12 has the glibc (2.36) and GCC (12.2) of DSM 7.2. Upstream's own image is
# built on Debian 13, whose binaries DSM cannot load.
ARG NODE_VERSION
ARG RUST_VERSION
FROM rust:${RUST_VERSION}-slim-bookworm AS rust

FROM node:${NODE_VERSION}-bookworm-slim AS native
ARG BASE_IMAGES_TAG
RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential ca-certificates cmake git jq meson ninja-build patchelf pkg-config \
      libbrotli-dev libdav1d-dev libexif-dev libexpat1-dev libglib2.0-dev libjpeg62-turbo-dev \
      liblcms2-dev libopenjp2-7-dev librsvg2-dev libspng-dev libtiff-dev libwebp-dev zlib1g-dev

# The codec revisions upstream ships with this Immich release.
ADD https://github.com/immich-app/base-images.git#${BASE_IMAGES_TAG}:server/sources /sources
COPY <<'EOF' /usr/local/bin/fetch
#!/bin/sh -e
# fetch <name>: check out the pinned revision of /sources/<name>.json into /src/<name>
git init -q "/src/$1" && cd "/src/$1"
git fetch -q --depth 1 "https://github.com/$(jq -r .repository "/sources/$1.json")" "$(jq -r .revision "/sources/$1.json")"
git checkout -q FETCH_HEAD
EOF
COPY <<'EOF' /usr/local/bin/cmake-install
#!/bin/sh -e
# cmake-install <source> [options]
src="$1"; shift
cmake -S "$src" -B "$src/build" -G Ninja -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_INSTALL_LIBDIR=lib -DBUILD_SHARED_LIBS=ON -DBUILD_TESTING=OFF "$@"
cmake --build "$src/build"
cmake --install "$src/build"
ldconfig
EOF
RUN chmod +x /usr/local/bin/fetch /usr/local/bin/cmake-install

# Debian 12's are too old: libjxl and libvips need highway 1.0.7, HDR HEIC needs libde265 1.0.16.
RUN git clone -q --depth 1 --branch 1.2.0 https://github.com/google/highway /src/highway && \
    cmake-install /src/highway -DHWY_ENABLE_TESTS=OFF -DHWY_ENABLE_EXAMPLES=OFF
RUN git clone -q --depth 1 --branch v1.1.3 https://github.com/strukturag/libde265 /src/libde265 && \
    cmake-install /src/libde265 -DENABLE_SDL=OFF -DENABLE_DECODER=OFF -DENABLE_ENCODER=OFF

RUN fetch libheif && cmake-install /src/libheif --preset=release-noplugins \
      -DWITH_LIBDE265=ON -DWITH_DAV1D=ON -DENABLE_PARALLEL_TILE_DECODING=ON -DWITH_LIBSHARPYUV=OFF \
      -DWITH_AOM_DECODER=OFF -DWITH_AOM_ENCODER=OFF -DWITH_X265=OFF -DWITH_EXAMPLES=OFF
# Sizeless SVE corrupts chroma upsampling above 128-bit vectors, so upstream disables it.
RUN fetch libjxl && git -C /src/libjxl submodule update -q --init --recursive --depth 1 --recommend-shallow && \
    cmake-install /src/libjxl -DJPEGXL_ENABLE_TOOLS=OFF -DJPEGXL_ENABLE_DOXYGEN=OFF \
      -DJPEGXL_ENABLE_MANPAGES=OFF -DJPEGXL_ENABLE_BENCHMARK=OFF -DJPEGXL_ENABLE_EXAMPLES=OFF \
      -DJPEGXL_FORCE_SYSTEM_BROTLI=ON -DJPEGXL_FORCE_SYSTEM_HWY=ON \
      -DJPEGXL_ENABLE_HWY_SVE=OFF -DJPEGXL_ENABLE_HWY_SVE2=OFF
RUN fetch libultrahdr && cmake-install /src/libultrahdr -DUHDR_BUILD_EXAMPLES=OFF \
      -DUHDR_ENABLE_HEIF=OFF -DUHDR_MAX_DIMENSION=65500

# Every loader is explicit, so a missing one fails here and not on the NAS. Without
# modules the codecs are linked in, and nothing depends on an install path.
RUN fetch libvips && cd /src/libvips && \
    meson setup build --buildtype=release --libdir=lib --auto-features=disabled \
      -Dmodules=disabled -Dcplusplus=false -Dexamples=false -Dtools=false \
      -Dexif=enabled -Dheif=enabled -Dhighway=enabled -Djpeg=enabled -Djpeg-xl=enabled \
      -Dlcms=enabled -Dopenjpeg=enabled -Drsvg=enabled -Dspng=enabled -Dtiff=enabled \
      -Duhdr=enabled -Dwebp=enabled -Dzlib=enabled && \
    ninja -C build install && ldconfig

COPY --from=rust /usr/local/rustup /usr/local/rustup
COPY --from=rust /usr/local/cargo /usr/local/cargo
ENV RUSTUP_HOME=/usr/local/rustup CARGO_HOME=/usr/local/cargo \
    PATH=/usr/local/cargo/bin:$PATH CI=1 COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN npm install --global corepack@latest && corepack enable pnpm

WORKDIR /immich
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .pnpmfile.cjs ./
COPY native ./native
RUN pnpm --filter @immich/native-core install --frozen-lockfile && \
    pnpm --filter @immich/native-core build

# DSM provides glibc and the GCC runtime; everything else is shipped. DT_RPATH, unlike
# RUNPATH, wins over the LD_LIBRARY_PATH that start-stop-status sets for PostgreSQL.
RUN cd native/crates/native_core_node/dist && \
    ldd ./*.node > /tmp/libs && cat /tmp/libs && ! grep 'not found' /tmp/libs && \
    awk '$2 == "=>" { print $3 }' /tmp/libs | \
      grep -vE '/(libc|libm|libdl|libpthread|librt|libresolv|libgcc_s|libstdc\+\+)\.so' | \
      xargs cp -L -t . && \
    chmod u+w ./*.so* && \
    patchelf --force-rpath --set-rpath '$ORIGIN' ./*.node ./*.so*

FROM scratch
COPY --from=native /immich/native/crates/native_core_node/dist /
