import os

# Set before importing the app in any test module.
os.environ["DATABASE_URL"] = "sqlite:///./test.db"
