// Maps profile.json social `icon` names to their react-icons component.
// Shared by Connect and Footer so social data lives only
// in profile.json — the component reference can't be serialized to JSON.
import { FaGithub, FaLinkedin } from "react-icons/fa";

export const SOCIAL_ICONS = {
  FaGithub,
  FaLinkedin,
};
