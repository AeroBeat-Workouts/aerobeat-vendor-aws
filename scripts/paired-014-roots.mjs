import { fileURLToPath } from "node:url";

export const aws = fileURLToPath(new URL("../", import.meta.url));
export const roots = {
  "aerobeat-bsgen-service": fileURLToPath(new URL("../../.paired-014-recordings-service/", import.meta.url)),
  "aerobeat-vendor-cognito": fileURLToPath(new URL("../../.paired-014-recordings-cognito/", import.meta.url)),
  "aerobeat-vendor-stripe": fileURLToPath(new URL("../../.paired-014-recordings-stripe/", import.meta.url)),
};
export const pins = {
  service014: "25edec39c5bf3a2a3506caf90504d713ffbdf2c2",
  serviceRecordings: "a7a3418974f0340c1847b4c0e005fd80b4475650",
  aws014: "f890967446a1f4e41f8ee7e2bd98d66b15834bce",
  awsRecordings: "9dac24279ef299d10f0ddfcc915474197edebae7",
  awsRecordingSettings: "b87e29fd633b0b5b7d0ce6faa84a6f98bfd4a039",
  cognito: "aa5f21c190624b4ea1712026a459337d45a6557b",
  stripe: "64852a91823abf8bab8cea220f6001a80730008d",
};
