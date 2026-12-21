interface Window { kd: import("../../preload").KdApi }

declare module "*.svg" {
  const url: string;
  export default url;
}
