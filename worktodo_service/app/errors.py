class ModelLoadError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code, self.message = code, message


class ServiceNotReady(Exception):
    pass


def body(error, message, errors=None, error_id=None):
    out = {"error": error, "message": message}
    if errors is not None:
        out["errors"] = errors
    if error_id:
        out["error_id"] = error_id
    return out
