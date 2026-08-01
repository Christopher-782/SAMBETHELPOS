(function () {
  "use strict";

  const LOGIN_ENDPOINT = "/login";

  const form = document.getElementById("login-form");
  const usernameInput = document.getElementById("username");
  const passwordInput = document.getElementById("password");
  const rememberMeInput = document.getElementById("remember-me");

  const submitBtn = document.getElementById("submit-btn");
  const btnText = document.getElementById("btn-text");
  const btnSpinner = document.getElementById("btn-spinner");
  const btnSuccess = document.getElementById("btn-success");

  const togglePasswordBtn = document.getElementById("toggle-password");
  const eyeIcon = document.getElementById("eye-icon");
  const eyeSlashIcon = document.getElementById("eye-slash-icon");

  const alertBox = document.getElementById("alert-box");
  const alertText = document.getElementById("alert-text");

  const usernameError = document.getElementById("username-error");
  const passwordError = document.getElementById("password-error");

  if (!form || !usernameInput || !passwordInput || !submitBtn || !alertBox) {
    console.error("Required login page elements are missing.");
    return;
  }

  /**
   * Toggle password visibility.
   */
  togglePasswordBtn?.addEventListener("click", function () {
    const shouldShowPassword = passwordInput.type === "password";

    passwordInput.type = shouldShowPassword ? "text" : "password";

    eyeIcon?.classList.toggle("hidden", shouldShowPassword);
    eyeSlashIcon?.classList.toggle("hidden", !shouldShowPassword);

    togglePasswordBtn.setAttribute("aria-pressed", String(shouldShowPassword));

    togglePasswordBtn.setAttribute(
      "aria-label",
      shouldShowPassword ? "Hide password" : "Show password",
    );
  });

  /**
   * Display an alert message.
   */
  function showAlert(message, type = "error") {
    alertBox.classList.remove(
      "hidden",
      "bg-red-50",
      "text-red-700",
      "border-red-200",
      "bg-green-50",
      "text-green-700",
      "border-green-200",
    );

    alertBox.classList.add("border");

    if (type === "success") {
      alertBox.classList.add(
        "bg-green-50",
        "text-green-700",
        "border-green-200",
      );
    } else {
      alertBox.classList.add("bg-red-50", "text-red-700", "border-red-200");
    }

    alertText.textContent = message;
  }

  /**
   * Hide the alert message.
   */
  function hideAlert() {
    alertBox.classList.add("hidden");
    alertText.textContent = "";
  }

  /**
   * Apply or remove a field validation error.
   */
  function setFieldError(input, errorElement, hasError) {
    input.setAttribute("aria-invalid", String(hasError));

    if (hasError) {
      errorElement.classList.remove("hidden");
      input.classList.remove("border-gray-200");
      input.classList.add("border-red-300", "focus:border-red-500");
      return;
    }

    errorElement.classList.add("hidden");
    input.classList.remove("border-red-300", "focus:border-red-500");
    input.classList.add("border-gray-200");
  }

  /**
   * Validate the login form.
   */
  function validateForm() {
    const usernameIsValid = usernameInput.value.trim().length > 0;

    // Do not trim the actual password because spaces may be intentional.
    const passwordIsValid = passwordInput.value.length > 0;

    setFieldError(usernameInput, usernameError, !usernameIsValid);
    setFieldError(passwordInput, passwordError, !passwordIsValid);

    return usernameIsValid && passwordIsValid;
  }

  /**
   * Update button state.
   */
  function setLoadingState(isLoading) {
    submitBtn.disabled = isLoading;
    submitBtn.setAttribute("aria-busy", String(isLoading));

    btnSpinner.classList.toggle("hidden", !isLoading);

    if (isLoading) {
      btnSuccess.classList.add("hidden");
      btnText.textContent = "Signing in...";
    } else {
      btnText.textContent = "Sign In";
    }
  }

  /**
   * Show invalid-form animation.
   */
  function shakeForm() {
    form.classList.remove("shake");

    // Force the browser to restart the animation.
    void form.offsetWidth;

    form.classList.add("shake");

    window.setTimeout(() => {
      form.classList.remove("shake");
    }, 500);
  }

  usernameInput.addEventListener("input", function () {
    if (usernameInput.value.trim()) {
      setFieldError(usernameInput, usernameError, false);
    }

    hideAlert();
  });

  passwordInput.addEventListener("input", function () {
    if (passwordInput.value.length > 0) {
      setFieldError(passwordInput, passwordError, false);
    }

    hideAlert();
  });

  form.addEventListener("submit", async function (event) {
    event.preventDefault();
    hideAlert();

    if (!validateForm()) {
      shakeForm();

      if (!usernameInput.value.trim()) {
        usernameInput.focus();
      } else {
        passwordInput.focus();
      }

      return;
    }

    const loginData = {
      username: usernameInput.value.trim().toLowerCase(),
      password: passwordInput.value,
      rememberMe: Boolean(rememberMeInput?.checked),
    };

    setLoadingState(true);

    try {
      const response = await fetch(LOGIN_ENDPOINT, {
        method: "POST",

        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },

        // Required when your backend stores the JWT in an HTTP-only cookie.
        credentials: "include",

        body: JSON.stringify(loginData),
      });

      let data = {};

      try {
        data = await response.json();
      } catch {
        data = {};
      }

      if (!response.ok) {
        if (response.status === 401) {
          throw new Error(data.message || "Invalid username or password.");
        }

        if (response.status === 403) {
          throw new Error(
            data.message ||
              "Your account is inactive. Contact an administrator.",
          );
        }

        if (response.status === 429) {
          throw new Error(
            data.message || "Too many login attempts. Please try again later.",
          );
        }

        throw new Error(data.message || "Unable to sign in. Please try again.");
      }

      btnSpinner.classList.add("hidden");
      btnSuccess.classList.remove("hidden");
      btnText.textContent = "Success!";

      submitBtn.classList.remove("bg-brand-green");
      submitBtn.classList.add("bg-brand-success");

      showAlert(data.message || "Login successful. Redirecting...", "success");

      const redirectUrl =
        typeof data.redirectUrl === "string" && data.redirectUrl.startsWith("/")
          ? data.redirectUrl
          : "/dashboard";

      window.setTimeout(() => {
        window.location.assign(redirectUrl);
      }, 700);
    } catch (error) {
      setLoadingState(false);

      showAlert(
        error instanceof Error
          ? error.message
          : "Unable to sign in. Please try again.",
        "error",
      );

      shakeForm();

      passwordInput.value = "";
      passwordInput.focus();
    }
  });

  window.addEventListener("DOMContentLoaded", function () {
    usernameInput.focus();
  });
})();
