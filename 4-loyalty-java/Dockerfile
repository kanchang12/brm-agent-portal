FROM eclipse-temurin:latest
WORKDIR /app
COPY . .
RUN javac -encoding UTF-8 *.java
ENV PORT=8000 JAVA_TOOL_OPTIONS="-Xmx128m -Dfile.encoding=UTF-8"
EXPOSE 8000
CMD ["java", "LoyaltySystem"]
