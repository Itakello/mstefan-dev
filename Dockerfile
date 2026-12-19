# Disposable operational preview canary; never merge this Dockerfile.
ARG OPENSHIP_COMMIT_SHA
FROM busybox:1.36@sha256:73aaf090f3d85aa34ee199857f03fa3a95c8ede2ffd4cc2cdb5b94e566b11662
RUN mkdir -p /www/en
COPY preview-retention-canary.txt /www/en/about
USER 65534:65534
EXPOSE 3000
CMD ["httpd", "-f", "-p", "3000", "-h", "/www"]
