import { registerRouteMessages } from "../route-messages";

export const passwordResetMessagesByLocale = {
  en: {
    passwordReset: {
      title: "Reset password",
      createPasswordTitle: "Create a password",
      description: "Enter your new password to access Savia.",
      createPasswordDescription:
        "Choose a secure password to finish activating your account.",
      newPassword: "New password",
      confirmPassword: "Confirm password",
      submit: "Save password",
      submitting: "Updating…",
      successTitle: "Password updated",
      successDescription:
        "You can now sign in to Savia with your new password.",
      goToSavia: "Go to Savia",
      backToLogin: "Back to sign in",
      errors: {
        invalidToken: "The reset link is not valid.",
        minLength: "Password must have at least 12 characters.",
        mismatch: "Passwords do not match.",
        failed: "The link expired or could not update password.",
        generic: "Could not update password.",
      },
    },
  },
  es: {
    passwordReset: {
      title: "Restablecer contraseña",
      createPasswordTitle: "Crea una contraseña",
      description: "Ingresa tu nueva contraseña para acceder a Savia.",
      createPasswordDescription:
        "Elige una contraseña segura para terminar de activar tu cuenta.",
      newPassword: "Nueva contraseña",
      confirmPassword: "Confirmar contraseña",
      submit: "Guardar contraseña",
      submitting: "Actualizando…",
      successTitle: "Contraseña actualizada",
      successDescription: "Ya puedes ingresar a Savia con tu nueva contraseña.",
      goToSavia: "Ir a Savia",
      backToLogin: "Volver a iniciar sesión",
      errors: {
        invalidToken: "El enlace de restablecimiento no es válido.",
        minLength: "La contraseña debe tener al menos 12 caracteres.",
        mismatch: "Las contraseñas no coinciden.",
        failed: "El enlace expiró o no fue posible actualizar la contraseña.",
        generic: "No fue posible actualizar la contraseña.",
      },
    },
  },
  pt: {
    passwordReset: {
      title: "Redefinir senha",
      createPasswordTitle: "Criar uma senha",
      description: "Digite sua nova senha para acessar o Savia.",
      createPasswordDescription:
        "Escolha uma senha segura para concluir a ativação da sua conta.",
      newPassword: "Nova senha",
      confirmPassword: "Confirmar senha",
      submit: "Salvar senha",
      submitting: "Atualizando…",
      successTitle: "Senha atualizada",
      successDescription:
        "Agora você já pode entrar no Savia com sua nova senha.",
      goToSavia: "Ir para o Savia",
      backToLogin: "Voltar ao login",
      errors: {
        invalidToken: "O link de redefinição não é válido.",
        minLength: "A senha deve ter pelo menos 12 caracteres.",
        mismatch: "As senhas não coincidem.",
        failed: "O link expirou ou não foi possível atualizar a senha.",
        generic: "Não foi possível atualizar a senha.",
      },
    },
  },
} as const;

registerRouteMessages(passwordResetMessagesByLocale);
