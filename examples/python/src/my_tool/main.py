"""The starting point of My Tool."""

NAME = "My Tool"


def greet(who: str = "world") -> str:
    """Return a friendly message."""
    return f"Hello {who}, this is {NAME}!"


def main() -> None:
    print(greet())


if __name__ == "__main__":
    main()
