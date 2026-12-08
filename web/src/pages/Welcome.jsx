import { useEffect } from "react";
import { getLang } from "../i18n.js";

// The front page is a static page of its own (public/welcome.html, welcome-en.html: built on the tasteskill kit in
// public/taste). #/welcome and a signed-out #/ go there, in the app's language; Log in there opens #/login.
const BASE = import.meta.env?.BASE_URL ?? "/";
export const landingUrl = () => BASE + (getLang() === "en" ? "welcome-en.html" : "welcome.html");

export default function Welcome() {
  useEffect(() => { location.replace(landingUrl()); }, []);
  return <div className="page home"><div className="home-skel" aria-hidden="true" /></div>;
}
