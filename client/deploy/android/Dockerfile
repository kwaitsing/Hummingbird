# Build image for the Hummingbird Slave Android app (Capacitor 8). Used by scripts/android.sh; nothing is
# installed on the host. Build context: this directory (the image needs no files from the repo).
#
#   docker build -t hb-android-build:<tag> client/deploy/android
#
# Toolchain (pinned, checksums verified):
#   Temurin JDK 21          (AGP 8.13 / Capacitor 8 compile with Java 21)
#   Android cmdline-tools   24.0 (17093898), platform android-36, build-tools 35.0.0 (AGP 8.13's default)
#   Node.js 22              (Capacitor CLI 8 needs Node >= 22)
#   Bun                     (web build and workspace install; same version as the lockfile was written with)
# Gradle itself is fetched by the project's wrapper (gradle-wrapper.properties) into GRADLE_USER_HOME, which
# scripts/android.sh keeps in a named volume.

FROM debian:trixie-slim

ARG JDK_URL=https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/OpenJDK21U-jdk_x64_linux_hotspot_21.0.13.1_2.tar.gz
ARG JDK_SHA256=bb8a93f9ae6e7a693b2b721e85dbeff26ae1a77447985a8d7afcdd9c7cf6222e

ARG CMDLINE_TOOLS_ZIP=commandlinetools-linux-17093898_latest.zip
# Google publishes the SHA-1 in repository2-3.xml; the SHA-256 was computed from the same download.
ARG CMDLINE_TOOLS_SHA1=004febf4fc1c08a429c3a8bb9811ce5b48c69652
ARG CMDLINE_TOOLS_SHA256=c71a5ad028f8cd0ed744b0876beb0007f93d082a7ba3e215685bb2b6420da9d3
ARG ANDROID_PLATFORM=android-36
ARG ANDROID_BUILD_TOOLS=35.0.0

ARG NODE_VERSION=22.23.5
ARG NODE_SHA256=cdeb8670a0c81f51b4dc4ac61919f9b1ad917b304bf8221eb939570663d240f8

ARG BUN_VERSION=1.4.5
# bun-linux-x64-baseline.zip from the release's SHASUMS256.txt (baseline: no AVX2 requirement).
ARG BUN_SHA256=dcb23a18a1c2fff12d57bcef696dbbb42eb67fde29f43816ecb595459a24c463

ENV DEBIAN_FRONTEND=noninteractive \
    JAVA_HOME=/opt/jdk \
    ANDROID_HOME=/opt/android-sdk \
    ANDROID_SDK_ROOT=/opt/android-sdk \
    LANG=C.UTF-8

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl unzip xz-utils git imagemagick \
 && rm -rf /var/lib/apt/lists/*

RUN set -eux; \
    curl -fsSLo /tmp/jdk.tar.gz "$JDK_URL"; \
    echo "$JDK_SHA256  /tmp/jdk.tar.gz" | sha256sum -c -; \
    mkdir -p /opt/jdk; \
    tar -xzf /tmp/jdk.tar.gz -C /opt/jdk --strip-components=1; \
    rm /tmp/jdk.tar.gz; \
    /opt/jdk/bin/java -version

RUN set -eux; \
    curl -fsSLo /tmp/node.tar.xz "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.xz"; \
    echo "$NODE_SHA256  /tmp/node.tar.xz" | sha256sum -c -; \
    tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1 --exclude='*/CHANGELOG.md' --exclude='*/README.md'; \
    rm /tmp/node.tar.xz; \
    node --version

RUN set -eux; \
    curl -fsSLo /tmp/bun.zip "https://github.com/oven-sh/bun/releases/download/bun-v${BUN_VERSION}/bun-linux-x64-baseline.zip"; \
    echo "$BUN_SHA256  /tmp/bun.zip" | sha256sum -c -; \
    unzip -q /tmp/bun.zip -d /tmp/bun; \
    install -m 0755 /tmp/bun/bun-linux-x64-baseline/bun /usr/local/bin/bun; \
    ln -s bun /usr/local/bin/bunx; \
    rm -rf /tmp/bun /tmp/bun.zip; \
    bun --version

RUN set -eux; \
    curl -fsSLo /tmp/clt.zip "https://dl.google.com/android/repository/${CMDLINE_TOOLS_ZIP}"; \
    echo "$CMDLINE_TOOLS_SHA1  /tmp/clt.zip" | sha1sum -c -; \
    echo "$CMDLINE_TOOLS_SHA256  /tmp/clt.zip" | sha256sum -c -; \
    mkdir -p "$ANDROID_HOME/cmdline-tools"; \
    unzip -q /tmp/clt.zip -d /tmp/clt; \
    mv /tmp/clt/cmdline-tools "$ANDROID_HOME/cmdline-tools/latest"; \
    rm -rf /tmp/clt /tmp/clt.zip; \
    export PATH="$JAVA_HOME/bin:$PATH"; \
    yes | "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --licenses > /dev/null; \
    "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --install \
      "platforms;${ANDROID_PLATFORM}" "build-tools;${ANDROID_BUILD_TOOLS}" > /dev/null; \
    chmod -R a+rX "$ANDROID_HOME"

ENV PATH=/opt/jdk/bin:/opt/android-sdk/cmdline-tools/latest/bin:/opt/android-sdk/build-tools/${ANDROID_BUILD_TOOLS}:/usr/local/bin:/usr/bin:/bin \
    GRADLE_USER_HOME=/gradle \
    BUN_INSTALL_CACHE_DIR=/gradle/bun-cache \
    CAPACITOR_TELEMETRY=false \
    DO_NOT_TRACK=1 \
    HOME=/tmp/home

# /gradle is a named volume at run time; /tmp/home is a writable HOME for any uid (--user).
RUN mkdir -p /gradle /tmp/home && chmod 1777 /gradle /tmp/home

WORKDIR /src
