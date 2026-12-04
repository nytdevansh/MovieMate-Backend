(function () {
  "use strict";
  var API_BASE = "/api";
  var form = document.getElementById("signin");
  var error = document.getElementById("error");
  form.addEventListener("submit", async function (event) {
    event.preventDefault();
    var button = form.querySelector("button");
    button.disabled = true;
    error.textContent = "";
    try {
      var response = await fetch(API_BASE + "/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: form.email.value.trim() })
      });
      var payload = await response.json();
      if (!response.ok) throw new Error(payload.error.message);
      window.location.assign("/dashboard.html");
    } catch (failure) {
      error.textContent = "Could not sign in: " + failure.message;
      button.disabled = false;
    }
  });
})();
