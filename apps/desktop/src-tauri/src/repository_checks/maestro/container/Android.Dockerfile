FROM eclipse-temurin:21-jdk-jammy AS java21
FROM node:24-bookworm-slim
ENV ANDROID_HOME=/opt/android ANDROID_SDK_ROOT=/opt/android JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64 \
    CI=true EXPO_NO_TELEMETRY=1 EXPO_NO_GIT_STATUS=1 DO_NOT_TRACK=1 \
    MAESTRO_CLI_NO_ANALYTICS=true MAESTRO_OPTS=--enable-native-access=ALL-UNNAMED \
    ADB_SERVER_SOCKET=tcp:127.0.0.1:5037 GRADLE_USER_HOME=/cache/gradle \
    npm_config_cache=/cache/npm npm_config_audit=false npm_config_fund=false
RUN apt-get update && apt-get install -y --no-install-recommends \
    openjdk-17-jdk-headless ca-certificates curl unzip git python3 rsync \
    ninja-build make g++ libstdc++6 libglu1-mesa libncurses6 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=java21 /opt/java/openjdk /opt/java/21
ENV PATH=/opt/android/cmdline-tools/latest/bin:/opt/android/platform-tools:/opt/maestro/bin:$PATH
RUN mkdir -p /opt/android/cmdline-tools && \
    curl -fSL --retry 3 https://dl.google.com/android/repository/commandlinetools-linux-14742923_latest.zip -o /tmp/tools.zip && \
    unzip -q /tmp/tools.zip -d /opt/android/cmdline-tools && \
    mv /opt/android/cmdline-tools/cmdline-tools /opt/android/cmdline-tools/latest && rm /tmp/tools.zip && \
    yes | sdkmanager --licenses >/dev/null && \
    sdkmanager 'platform-tools' 'platforms;android-35' 'platforms;android-36' 'build-tools;35.0.0' 'build-tools;36.0.0'
RUN curl -fSL --retry 3 https://github.com/mobile-dev-inc/Maestro/releases/download/cli-2.13.0/maestro.zip -o /tmp/maestro.zip && \
    unzip -q /tmp/maestro.zip -d /opt && rm /tmp/maestro.zip && \
    npm install --global --force corepack@0.34.6 && corepack enable
COPY run.py bridge.py /opt/inlark/
WORKDIR /workspace
ENTRYPOINT ["python3", "-u", "/opt/inlark/bridge.py"]
