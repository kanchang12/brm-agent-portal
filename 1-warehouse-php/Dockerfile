FROM php:8-cli
WORKDIR /app
COPY . .
RUN php seed.php
ENV PORT=8000 PHP_CLI_SERVER_WORKERS=4
EXPOSE 8000
CMD ["sh", "-c", "exec php -d display_errors=0 -d log_errors=1 -S 0.0.0.0:${PORT} index.php"]
