import { PLATFORM_ENDPOINTS } from "../../presets/host-transport";
import { giteaLike } from "../gitea";

export const forgejo = giteaLike("forgejo", PLATFORM_ENDPOINTS.forgejo);
