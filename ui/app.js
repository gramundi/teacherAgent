const form = document.querySelector("#lesson-form");
const status = document.querySelector("#status");

form.addEventListener("submit", (event) => {
  event.preventDefault();
  status.textContent = "Lesson search is not available yet. This is a UI prototype.";
});
