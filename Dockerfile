FROM ubuntu:24.04
LABEL org.opencontainers.image.source="https://github.com/DC1024/narrator-studio"
# The exact package tested in the clean Ubuntu job. Do not copy the checkout.
COPY dist/narrator-studio.deb dist/SHA256SUMS /tmp/
RUN cd /tmp && sha256sum -c SHA256SUMS && apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ./narrator-studio.deb \
 && rm -f narrator-studio.deb SHA256SUMS && rm -rf /var/lib/apt/lists/*
WORKDIR /usr/share/narrator-studio
USER 65532:65532
EXPOSE 17362
HEALTHCHECK --interval=5s --timeout=3s --retries=6 CMD ["node","-e","fetch('http://127.0.0.1:17362/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
ENTRYPOINT ["/usr/bin/node","server.mjs","--container"]
