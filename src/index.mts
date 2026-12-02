import rpc from './index.js';

export import Client = rpc.Client;
export import DiscordWebSocket = rpc.DiscordWebSocket;
export import HieuxyzRPC = rpc.HieuxyzRPC;
export import ActivityFlags = rpc.ActivityFlags;
export import ImageService = rpc.ImageService;
export const DEFAULT_IMAGE_SERVICE_URL = rpc.DEFAULT_IMAGE_SERVICE_URL;
export import RpcImage = rpc.RpcImage;
export import DiscordImage = rpc.DiscordImage;
export import ExternalImage = rpc.ExternalImage;
export import LocalImage = rpc.LocalImage;
export import RawImage = rpc.RawImage;
export import ApplicationImage = rpc.ApplicationImage;
export import logger = rpc.logger;
export import ActivityType = rpc.ActivityType;
export import UserFlags = rpc.UserFlags;
export type * from './index.js';
export default rpc;
