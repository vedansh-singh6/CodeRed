# LegacyLift AI public demo image: Node + JDK 17 + GnuCOBOL, so the harness really
# compiles and runs both the COBOL and the Java. No API key is baked in: set
# GEMINI_API_KEY as a secret on the hosting platform (optional; without it the
# demo uses Replay of saved real Gemini runs, Reference and Wrong-translation modes).
FROM node:22-bookworm-slim AS node

FROM ubuntu:24.04
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      openjdk-17-jdk-headless gnucobol3 ca-certificates tini \
 && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin/node /usr/local/bin/node

# Small, fast JVMs for the many short java runs (stdout is what is compared; the
# "Picked up JAVA_TOOL_OPTIONS" notice goes to stderr and is ignored).
ENV JAVA_TOOL_OPTIONS="-XX:+UseSerialGC -XX:TieredStopAtLevel=1 -Xss512k -Xmx96m" \
    NODE_ENV=production \
    PUBLIC_DEMO=1 \
    HOST=0.0.0.0 \
    PORT=10000

WORKDIR /app
COPY . .
RUN useradd -m -u 10001 legacylift && mkdir -p generated && chown -R legacylift /app
USER legacylift

EXPOSE 10000
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "server/index.js"]
