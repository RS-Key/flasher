// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

export const RS_KEY_REPOSITORY = "RS-Key/RS-Key";
export const RS_KEY_REPOSITORY_ID = 1266469959;
export const RS_KEY_OWNER_ID = "293686327";
export const RS_KEY_RELEASE_API = `https://api.github.com/repos/${RS_KEY_REPOSITORY}/releases`;

// GitHub signed each immutable release with its owner at publication.
// The digest names the tag object, which can differ from its target commit.
const legacyReleases = new Map([
  ["v0.5.0", { id: 467107153, digest: "sha1:b867df2c42444d1ece2b7f85530ed3112f3f3a71" }],
  ["v0.4.11", { id: 392369384, digest: "sha1:ff282ff36532752deaf4bc55024cc606eeebab9c" }],
  ["v0.4.10", { id: 370369339, digest: "sha1:977e7b67ae74db48424d44ae70f694bd6c92b6d3" }],
  ["v0.4.9", { id: 367516125, digest: "sha1:bee34e61603486b3acd9d8d5454c883385a11401" }],
  ["v0.4.8", { id: 367249465, digest: "sha1:0143e543fecdc75b382f4b0e2ce4c38721a41884" }],
  ["v0.4.6", { id: 366033628, digest: "sha1:b7d81356415073964478eb0fa095a018347745f9" }],
  ["v0.4.5", { id: 363930436, digest: "sha1:1845e5ebddf926362a96dfabdfca6d1bdb721f8d" }],
  ["v0.4.4", { id: 360704599, digest: "sha1:3b07d0e212ddf473a35a05e2cf4a5a20b92ce1a7" }],
  ["v0.4.3", { id: 359895380, digest: "sha1:308d7f951a7a27369dda0b057039bed3c56382c4" }],
  ["v0.4.2", { id: 359592495, digest: "sha1:8200a032ddb959deff83face231b472a555dfdd6" }],
  ["v0.4.1", { id: 359515976, digest: "sha1:d1c58ad7ce87e9e1de2d15d508caee4bf1e943ce" }],
  ["v0.4.0", { id: 357756356, digest: "sha1:bd5d8c96f671831a89e29b88b3a4abed6c2dcc47" }],
  ["v0.3.10", { id: 356453446, digest: "sha1:2649c0ecb59ebd2e07923ba45c175cb5a82fdfca" }],
  ["v0.3.9", { id: 356261409, digest: "sha1:946411dfa18f0672cecbad2ed9d2beee7d94d921" }],
  ["v0.3.8", { id: 356238222, digest: "sha1:ab96c1b3ac9629e4acec189bbbed6c0d05d83d78" }],
  ["v0.3.7", { id: 355829756, digest: "sha1:81e78ccfeb932099968243e4c3f1afb9370f5cc9" }],
  ["v0.3.6", { id: 354800646, digest: "sha1:e155bc3c96982f6c6acdb9a1615359286cacdd84" }],
  ["v0.3.5", { id: 353480971, digest: "sha1:e6a3166e34a1e9919eae3d1ed7583e13225b2fc1" }],
  ["v0.3.4", { id: 352826328, digest: "sha1:d504b012da3d8c76d161dee0e340397044b68202" }],
  ["v0.3.3", { id: 351882127, digest: "sha1:604ef0ebc2f50d0e7e8d4050c93881aaa8c6fd2e" }],
  ["v0.3.2", { id: 350645296, digest: "sha1:834328e3d95fbc4a08a711dc28059251ea006312" }],
  ["v0.3.1", { id: 349292300, digest: "sha1:edf0ab6bb9e7610a10a8c98ebf2ba39a9bc7ce40" }],
  ["v0.3.0", { id: 348353131, digest: "sha1:1d2a3332c70a076c8d2f64ab9ff1f434dcb003d3" }],
  ["v0.2.8", { id: 342576519, digest: "sha1:f27cac9257a85c9088e8ddb3cfaeb27e65a43803" }],
  ["v0.2.7", { id: 342567289, digest: "sha1:cfa9c13f6761521422bade0ad0f2643d0e08aa58" }],
  ["v0.2.6", { id: 342539549, digest: "sha1:ef972cc404e799c27a0dc215234ae7df0d53c5ab" }],
  ["v0.2.5", { id: 342371102, digest: "sha1:ab4d779816d5603c690c3b9b193c02d6bb83f2a1" }],
  ["v0.2.4", { id: 341723890, digest: "sha1:821cf4db88c725cb7b276b05e500187bf36c5267" }],
  ["v0.2.3", { id: 341148199, digest: "sha1:93ab96ea60c6170709dc1f8e57f032d5996559ed" }],
  ["v0.2.2", { id: 339780283, digest: "sha1:3cdbb29d3951b1adbfde91bcd3232e573d978a30" }],
  ["v0.2.0", { id: 339340846, digest: "sha1:9901488238384b415c83eba8d85541718c454a8d" }],
  ["v0.1.0", { id: 339056619, digest: "sha1:efbc1527dcef7fffa73dda51c988785a6568212d" }],
]);

export function releasePublisher(tag: string, id: number, refDigest: string) {
  const prior = legacyReleases.get(tag);
  if (!prior) return { repository: RS_KEY_REPOSITORY, ownerId: RS_KEY_OWNER_ID };
  if (prior.id !== id || prior.digest !== refDigest) {
    throw new Error(`The release attestation does not describe the original ${tag} release.`);
  }
  return { repository: "TheMaxMur/RS-Key", ownerId: "31189199" };
}
