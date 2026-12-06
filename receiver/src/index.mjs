import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createListener, postToDiscord } from "./listener.mjs";

const { REPORTS_BUCKET, DISCORD_WEBHOOK_URL } = process.env;
if (!REPORTS_BUCKET) {
  throw new Error("Set REPORTS_BUCKET.");
}
const s3 = new S3Client({ maxAttempts: 2 });

export const handler = createListener({
  store: (key, file) =>
    s3.send(new PutObjectCommand({ Bucket: REPORTS_BUCKET, Key: key, Body: file, ContentType: "text/csv; charset=utf-8" })),
  post: DISCORD_WEBHOOK_URL ? (file) => postToDiscord(DISCORD_WEBHOOK_URL, file) : async () => {},
});
