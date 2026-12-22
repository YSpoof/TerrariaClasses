import { createApp } from "vue";
import { registerSW } from "virtual:typed-sw-register";
import App from "./App.vue";
import router from "./router";

createApp(App).use(router).mount("#app");

registerSW().catch((error) => {
  console.error("Service Worker registration failed:", error);
});

// A new worker replaced the one that served this page: its caches are gone.
const workers = navigator.serviceWorker;
if (workers) {
  let controlled = Boolean(workers.controller);
  workers.addEventListener("controllerchange", () => {
    if (controlled) location.reload();
    controlled = true;
  });
}
