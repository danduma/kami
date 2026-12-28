"""What an installation for a test leaves in Docker after `docker compose down --volumes`."""
import subprocess


def forget_images(project, docker="docker"):
    """Takes away the names that the recovery service gave images for this Compose project and its
    accounts. They would keep the images of every run."""
    found = subprocess.run([docker, "images", "--format", "{{.Repository}}:{{.Tag}}"], capture_output=True, text=True, check=False).stdout.split()
    for name in found:
        repository, tag = name.rsplit(":", 1)
        if repository in OF_KEEPER and (tag == project or tag.startswith(project + "-")):
            subprocess.run([docker, "rmi", name], capture_output=True, check=False)


# As in internal/keeper/docker.go.
OF_KEEPER = {f"kami-{kind}/{role}" for kind in ("factory", "last", "version", "mine") for role in ("host", "controller")}
