"""The federated learning engine: NumPy only, no web or database imports.

A model is one flat float32 vector, so a client update is a vector, a buffer of updates is
a (clients, parameters) matrix, and every defence is ordinary linear algebra on that matrix.
"""
